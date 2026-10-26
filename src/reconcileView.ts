// WebView panel for reconciliation UI
// Displays uncleared transactions and allows toggling status

import * as vscode from "vscode";
import {
  ReconcileLedgerInterface,
  ReconciliationEntry,
} from "./reconcileLedgerInterface";
import { ReconcileFileEditor } from "./reconcileFileEditor";
import { parseBalance, formatBalance } from "./reconcileBalanceParser";
import { CoalescingTask } from "./coalesce";

interface ReconcileState {
  account: string;
  targetBalance: number | null;
  transactions: ReconciliationEntry[];
  clearedPendingBalance: string;
  lastClearedTransaction: ReconciliationEntry | null;
  filePath: string;
  reverseOrder: boolean;
  selectedLineNumber: number | null;
}

/* c8 ignore start - WebView UI code that requires interactive testing */
export class ReconcileViewProvider {
  private panel: vscode.WebviewPanel | undefined;
  private state: ReconcileState | undefined;
  private fileWatcher: vscode.FileSystemWatcher | undefined;
  // Cache accounts per file path
  private accountCacheByFile: Map<string, string[]> = new Map();
  // File-change bursts merge into a single ledger run per task.
  private readonly refreshTask = new CoalescingTask(() => this.runRefresh());
  private readonly accountCacheTasks = new Map<string, CoalescingTask>();

  constructor(private context: vscode.ExtensionContext) {}

  // Warm the account cache in the background for faster first use
  warmCache(filePath: string): void {
    this.refreshAccountCache(filePath);
  }

  private async getAccounts(filePath: string): Promise<string[]> {
    const cached = this.accountCacheByFile.get(filePath);
    if (cached) {
      return cached;
    }
    const ledgerInterface = new ReconcileLedgerInterface(filePath);
    const accounts = await ledgerInterface.getAccounts();
    this.accountCacheByFile.set(filePath, accounts);
    return accounts;
  }

  private refreshAccountCache(filePath: string): void {
    // Fire-and-forget background refresh of account cache
    let task = this.accountCacheTasks.get(filePath);
    if (!task) {
      task = new CoalescingTask(async () => {
        const ledgerInterface = new ReconcileLedgerInterface(filePath);
        const accounts = await ledgerInterface.getAccounts();
        this.accountCacheByFile.set(filePath, accounts);
      });
      this.accountCacheTasks.set(filePath, task);
    }
    task.request();
  }

  async show(filePath: string, account?: string) {
    // If no account provided, let user pick one
    if (!account) {
      const accounts = await this.getAccounts(filePath);

      if (accounts.length === 0) {
        vscode.window.showErrorMessage("No accounts found in ledger file");
        return;
      }

      const selectedAccount = await vscode.window.showQuickPick(accounts, {
        placeHolder: "Select account to reconcile",
      });

      if (!selectedAccount) {
        return;
      }

      account = selectedAccount;
    } else {
      // Pre-populate account cache in background for faster "switch account"
      this.refreshAccountCache(filePath);
    }

    // Initialize state
    this.state = {
      account,
      targetBalance: null,
      transactions: [],
      clearedPendingBalance: "$0.00",
      lastClearedTransaction: null,
      filePath,
      reverseOrder: false,
      selectedLineNumber: null,
    };

    // Create or reveal panel
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel(
        "ledgerReconcile",
        `Reconcile: ${account}`,
        vscode.ViewColumn.Beside,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
        },
      );

      this.panel.onDidDispose(
        () => {
          this.panel = undefined;
          this.disposeWatcher();
        },
        null,
        this.context.subscriptions,
      );

      this.panel.webview.onDidReceiveMessage(
        (message) => this.handleMessage(message),
        undefined,
        this.context.subscriptions,
      );
    }

    // Set up file watcher
    this.setupFileWatcher(filePath);

    // Load initial data and update UI
    await this.refresh();
  }

  private setupFileWatcher(filePath: string) {
    this.disposeWatcher();

    const uri = vscode.Uri.file(filePath);
    this.fileWatcher = vscode.workspace.createFileSystemWatcher(uri.fsPath);

    this.fileWatcher.onDidChange(() => {
      this.refreshAccountCache(filePath);
      this.refresh();
    });
    this.fileWatcher.onDidCreate(() => {
      this.refreshAccountCache(filePath);
      this.refresh();
    });
    this.fileWatcher.onDidDelete(() => {
      if (this.panel) {
        this.panel.webview.html = this.getErrorHtml("Ledger file was deleted");
      }
    });

    this.context.subscriptions.push(this.fileWatcher);
  }

  private disposeWatcher() {
    if (this.fileWatcher) {
      this.fileWatcher.dispose();
      this.fileWatcher = undefined;
    }
  }

  private refresh(): Promise<void> {
    return this.refreshTask.request();
  }

  private async runRefresh() {
    if (!this.panel || !this.state) {
      return;
    }

    try {
      const ledgerInterface = new ReconcileLedgerInterface(this.state.filePath);

      this.state.transactions =
        await ledgerInterface.getUnclearedTransactionsForAccount(
          this.state.account,
        );
      this.state.clearedPendingBalance =
        await ledgerInterface.getClearedAndPendingBalance(this.state.account);
      this.state.lastClearedTransaction =
        this.state.transactions.length === 0
          ? await ledgerInterface.getLastClearedTransaction(this.state.account)
          : null;

      this.panel.webview.html = this.getHtml();
      this.panel.title = `Reconcile: ${this.state.account}`;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      this.panel.webview.html = this.getErrorHtml(errorMessage);
    }
  }

  private async handleMessage(message: {
    command: string;
    [key: string]: unknown;
  }) {
    if (!this.state) {
      return;
    }

    switch (message.command) {
      case "toggle": {
        const lineNumber = message.lineNumber as number;
        const currentStatus = message.currentStatus as "" | "!" | "*";
        const newStatus = currentStatus === "" ? "!" : "";
        const selectedIndex = message.selectedIndex as number;

        const editor = new ReconcileFileEditor(this.state.filePath);
        const success = editor.updatePostingsStatus(
          [lineNumber],
          currentStatus,
          newStatus,
        );

        if (!success) {
          vscode.window.showErrorMessage("Failed to toggle posting status");
        } else {
          // Calculate the next row's line number to select after refresh
          const displayTransactions = this.state.reverseOrder
            ? [...this.state.transactions].reverse()
            : this.state.transactions;
          const allPostings = displayTransactions.flatMap((tx) =>
            tx.accountPostings.map((p) => p.lineNumber),
          );
          const nextIndex = selectedIndex + 1;
          if (nextIndex < allPostings.length) {
            this.state.selectedLineNumber = allPostings[nextIndex];
          } else {
            // Stay on current if at end
            this.state.selectedLineNumber = lineNumber;
          }
        }
        // File watcher will trigger refresh
        break;
      }

      case "reconcileAll": {
        // Find all pending postings and mark them as cleared
        const pendingPostings: number[] = [];
        for (const tx of this.state.transactions) {
          for (const posting of tx.accountPostings) {
            if (posting.status === "!") {
              pendingPostings.push(posting.lineNumber);
            }
          }
        }

        if (pendingPostings.length === 0) {
          vscode.window.showInformationMessage("No pending postings to clear");
          return;
        }

        const confirm = await vscode.window.showQuickPick(["Yes", "No"], {
          placeHolder: `Clear ${pendingPostings.length} pending posting(s)?`,
        });

        if (confirm !== "Yes") {
          return;
        }

        const editor = new ReconcileFileEditor(this.state.filePath);
        const success = editor.updatePostingsStatus(pendingPostings, "!", "*");

        if (!success) {
          vscode.window.showErrorMessage("Failed to clear pending postings");
        }
        break;
      }

      case "toggleAll": {
        // If any uncleared, mark all as pending; otherwise mark all as uncleared
        const unclearedPostings: number[] = [];
        const pendingPostings: number[] = [];

        for (const tx of this.state.transactions) {
          for (const posting of tx.accountPostings) {
            if (posting.status === "") {
              unclearedPostings.push(posting.lineNumber);
            } else if (posting.status === "!") {
              pendingPostings.push(posting.lineNumber);
            }
          }
        }

        const editor = new ReconcileFileEditor(this.state.filePath);
        if (unclearedPostings.length > 0) {
          // Mark all uncleared as pending
          editor.updatePostingsStatus(unclearedPostings, "", "!");
        } else if (pendingPostings.length > 0) {
          // Mark all pending as uncleared
          editor.updatePostingsStatus(pendingPostings, "!", "");
        }
        break;
      }

      case "openInEditor": {
        const lineNumber = message.lineNumber as number;
        const uri = vscode.Uri.file(this.state.filePath);
        const document = await vscode.workspace.openTextDocument(uri);
        const existingEditor = vscode.window.visibleTextEditors.find(
          (e) => e.document.uri.toString() === uri.toString(),
        );
        const editorView = await vscode.window.showTextDocument(
          document,
          existingEditor?.viewColumn ?? vscode.ViewColumn.One,
        );

        const position = new vscode.Position(lineNumber - 1, 0);
        editorView.selection = new vscode.Selection(position, position);
        editorView.revealRange(
          new vscode.Range(position, position),
          vscode.TextEditorRevealType.InCenter,
        );
        break;
      }

      case "scrollToLine": {
        // Scroll editor to show line without taking focus from webview
        const lineNumber = message.lineNumber as number;
        const uri = vscode.Uri.file(this.state.filePath);
        const document = await vscode.workspace.openTextDocument(uri);
        const existingEditor = vscode.window.visibleTextEditors.find(
          (e) => e.document.uri.toString() === uri.toString(),
        );
        // Use preserveFocus to keep focus in the webview
        const editorView = await vscode.window.showTextDocument(document, {
          viewColumn: existingEditor?.viewColumn ?? vscode.ViewColumn.One,
          preserveFocus: true,
        });

        const position = new vscode.Position(lineNumber - 1, 0);
        editorView.selection = new vscode.Selection(position, position);
        editorView.revealRange(
          new vscode.Range(position, position),
          vscode.TextEditorRevealType.InCenter,
        );
        break;
      }

      case "setTarget": {
        const input = await vscode.window.showInputBox({
          prompt: "Enter target balance (e.g., $1,234.56)",
          value: this.state.targetBalance
            ? formatBalance(this.state.targetBalance)
            : "",
        });

        if (input !== undefined) {
          try {
            this.state.targetBalance = parseBalance(input);
            this.panel!.webview.html = this.getHtml();
          } catch {
            vscode.window.showErrorMessage("Invalid balance format");
          }
        }
        break;
      }

      case "switchAccount": {
        const accounts = await this.getAccounts(this.state.filePath);
        const selectedAccount = await vscode.window.showQuickPick(accounts, {
          placeHolder: "Select account to reconcile",
        });

        if (selectedAccount) {
          this.state.account = selectedAccount;
          this.state.targetBalance = null;
          await this.refresh();
        }
        break;
      }

      case "refresh":
        await this.refresh();
        break;

      case "toggleSort":
        this.state.reverseOrder = !this.state.reverseOrder;
        this.panel!.webview.html = this.getHtml();
        break;

      case "selectionChanged":
        this.state.selectedLineNumber = message.lineNumber as number;
        break;
    }
  }

  private getHtml(): string {
    if (!this.state) {
      return this.getErrorHtml("No state");
    }

    const {
      account,
      targetBalance,
      transactions,
      clearedPendingBalance,
      lastClearedTransaction,
    } = this.state;

    // Calculate delta if target is set
    let deltaHtml = "";
    if (targetBalance !== null) {
      const clearedAmount = parseBalance(clearedPendingBalance);
      const delta = targetBalance - clearedAmount;
      const deltaFormatted = formatBalance(delta);
      const deltaClass =
        Math.abs(delta) < 0.01 ? "delta-zero" : "delta-nonzero";
      deltaHtml = `<span class="${deltaClass}">Delta: ${deltaFormatted}</span>`;
    }

    // Build transaction rows (optionally in reverse order)
    const displayTransactions = this.state.reverseOrder
      ? [...transactions].reverse()
      : transactions;

    let rows: string;
    if (displayTransactions.length === 0 && lastClearedTransaction) {
      const lastClearedPosting = lastClearedTransaction.accountPostings[0];
      rows = `
        <tr class="info-message-row">
          <td colspan="6">All transactions cleared. Last cleared transaction:</td>
        </tr>
        <tr class="info-message-row">
          <td class="status">*</td>
          <td class="line">${lastClearedTransaction.lineNumber}</td>
          <td class="date">${lastClearedTransaction.date}</td>
          <td class="check">${lastClearedTransaction.checkCode}</td>
          <td class="amount">${lastClearedPosting?.amount ?? ""}</td>
          <td class="description">${this.escapeHtml(lastClearedTransaction.description)}</td>
        </tr>
      `;
    } else {
      rows = displayTransactions
        .map((tx) => {
          return tx.accountPostings
            .map((posting) => {
              const statusIcon = posting.status === "!" ? "!" : "·";
              const rowClass = posting.status === "!" ? "pending" : "";
              return `
              <tr class="${rowClass}" data-line="${posting.lineNumber}" data-status="${posting.status}" tabindex="0">
                <td class="status">${statusIcon}</td>
                <td class="line">${tx.lineNumber}</td>
                <td class="date">${tx.date}</td>
                <td class="check">${tx.checkCode}</td>
                <td class="amount">${posting.amount}</td>
                <td class="description">${this.escapeHtml(tx.description)}</td>
              </tr>
            `;
            })
            .join("");
        })
        .join("");
    }

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Reconcile</title>
    <style>
        body {
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
            margin: 0;
            padding: 10px;
        }
        .info-panel {
            margin-bottom: 15px;
            padding: 10px;
            background-color: var(--vscode-editor-inactiveSelectionBackground);
            border-radius: 4px;
        }
        .info-row {
            display: flex;
            justify-content: space-between;
            margin-bottom: 5px;
        }
        .info-row:last-child {
            margin-bottom: 0;
        }
        .delta-zero {
            color: var(--vscode-testing-iconPassed);
            font-weight: bold;
        }
        .delta-nonzero {
            color: var(--vscode-testing-iconFailed);
            font-weight: bold;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            font-family: var(--vscode-editor-font-family);
            font-size: var(--vscode-editor-font-size);
        }
        th, td {
            padding: 4px 8px;
            text-align: left;
            border-bottom: 1px solid var(--vscode-widget-border);
        }
        th {
            background-color: var(--vscode-editor-inactiveSelectionBackground);
            font-weight: bold;
        }
        tr.pending {
            background-color: var(--vscode-diffEditor-insertedTextBackground);
        }
        tr.info-message-row {
            font-style: italic;
            color: var(--vscode-descriptionForeground);
            background-color: var(--vscode-editor-inactiveSelectionBackground);
            cursor: default;
        }
        .status {
            width: 20px;
            text-align: center;
            cursor: pointer;
        }
        .line {
            width: 50px;
        }
        .date {
            width: 90px;
        }
        .check {
            width: 60px;
        }
        .amount {
            width: 100px;
            text-align: right;
        }
        .toolbar {
            margin-top: 15px;
            display: flex;
            gap: 10px;
            flex-wrap: wrap;
        }
        button {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            padding: 6px 12px;
            cursor: pointer;
            border-radius: 2px;
        }
        button:hover {
            background-color: var(--vscode-button-hoverBackground);
        }
        .clickable {
            cursor: pointer;
        }
        tr:focus {
            outline: 2px solid var(--vscode-focusBorder);
            outline-offset: -2px;
        }
        tr.selected {
            outline: 2px solid var(--vscode-focusBorder);
            outline-offset: -2px;
        }
    </style>
</head>
<body>
    <div class="info-panel">
        <div class="info-row">
            <span>Account: <strong>${this.escapeHtml(account)}</strong></span>
            <span>Target: <strong class="clickable" onclick="setTarget()">${targetBalance !== null ? formatBalance(targetBalance) : "(not set)"}</strong></span>
        </div>
        <div class="info-row">
            <span>Cleared+Pending: <strong>${clearedPendingBalance}</strong></span>
            ${deltaHtml}
        </div>
    </div>

    <table>
        <thead>
            <tr>
                <th></th>
                <th>Line</th>
                <th>Date</th>
                <th>Check</th>
                <th>Amount</th>
                <th>Description</th>
            </tr>
        </thead>
        <tbody>
            ${rows}
        </tbody>
    </table>

    <div class="toolbar">
        <button onclick="toggleAll()">! Toggle All</button>
        <button onclick="reconcileAll()">C Clear All !</button>
        <button onclick="setTarget()">T Set Target</button>
        <button onclick="toggleSort()">S Reverse Sort</button>
        <button onclick="switchAccount()">A Switch Account</button>
        <button onclick="refresh()">R Refresh</button>
    </div>

    <script>
        const vscode = acquireVsCodeApi();
        const rows = Array.from(document.querySelectorAll('tbody tr:not(.info-message-row)'));
        let selectedIndex = -1;

        function selectRow(index, shouldFocus = true) {
            // Remove selection from previous row
            if (selectedIndex >= 0 && selectedIndex < rows.length) {
                rows[selectedIndex].classList.remove('selected');
            }

            // Select new row
            selectedIndex = index;
            if (selectedIndex >= 0 && selectedIndex < rows.length) {
                rows[selectedIndex].classList.add('selected');
                if (shouldFocus) {
                    rows[selectedIndex].focus();
                }
                rows[selectedIndex].scrollIntoView({ block: 'nearest' });
                // Notify extension and scroll editor to show line (without taking focus)
                const lineNumber = parseInt(rows[selectedIndex].dataset.line);
                vscode.postMessage({
                    command: 'selectionChanged',
                    lineNumber: lineNumber
                });
                vscode.postMessage({
                    command: 'scrollToLine',
                    lineNumber: lineNumber
                });
            }
        }

        function toggleCurrentRow() {
            if (selectedIndex >= 0 && selectedIndex < rows.length) {
                const row = rows[selectedIndex];
                const lineNumber = parseInt(row.dataset.line);
                const currentStatus = row.dataset.status;
                vscode.postMessage({
                    command: 'toggle',
                    lineNumber: lineNumber,
                    currentStatus: currentStatus,
                    selectedIndex: selectedIndex
                });
            }
        }

        function openCurrentRowInEditor() {
            if (selectedIndex >= 0 && selectedIndex < rows.length) {
                const row = rows[selectedIndex];
                const lineNumber = parseInt(row.dataset.line);
                vscode.postMessage({
                    command: 'openInEditor',
                    lineNumber: lineNumber
                });
            }
        }

        rows.forEach((row, index) => {
            row.addEventListener('click', (e) => {
                selectRow(index);
                const currentStatus = row.dataset.status;

                if (e.target.classList.contains('status')) {
                    // Toggle status
                    const lineNumber = parseInt(row.dataset.line);
                    vscode.postMessage({
                        command: 'toggle',
                        lineNumber: lineNumber,
                        currentStatus: currentStatus,
                        selectedIndex: index
                    });
                }
                // Otherwise just select (scrollToLine is sent by selectRow)
            });
        });

        function toggleAll() {
            vscode.postMessage({ command: 'toggleAll' });
        }

        function reconcileAll() {
            vscode.postMessage({ command: 'reconcileAll' });
        }

        function setTarget() {
            vscode.postMessage({ command: 'setTarget' });
        }

        function switchAccount() {
            vscode.postMessage({ command: 'switchAccount' });
        }

        function refresh() {
            vscode.postMessage({ command: 'refresh' });
        }

        function toggleSort() {
            vscode.postMessage({ command: 'toggleSort' });
        }

        // Keyboard shortcuts
        document.addEventListener('keydown', (e) => {
            // Navigation
            if (e.key === 'ArrowDown' || e.key === 'j') {
                e.preventDefault();
                if (selectedIndex < rows.length - 1) {
                    selectRow(selectedIndex + 1);
                } else if (selectedIndex === -1 && rows.length > 0) {
                    selectRow(0);
                }
            } else if (e.key === 'ArrowUp' || e.key === 'k') {
                e.preventDefault();
                if (selectedIndex > 0) {
                    selectRow(selectedIndex - 1);
                } else if (selectedIndex === -1 && rows.length > 0) {
                    selectRow(rows.length - 1);
                }
            } else if (e.key === ' ') {
                // Space to toggle current row
                e.preventDefault();
                toggleCurrentRow();
            } else if (e.key === 'Enter') {
                // Enter to open in editor
                e.preventDefault();
                openCurrentRowInEditor();
            }
            // Commands
            else if (e.key === '!') toggleAll();
            else if (e.key === 'c' || e.key === 'C') reconcileAll();
            else if (e.key === 't' || e.key === 'T') setTarget();
            else if (e.key === 's' || e.key === 'S') toggleSort();
            else if (e.key === 'a' || e.key === 'A') switchAccount();
            else if (e.key === 'r' || e.key === 'R') refresh();
        });

        // Restore selection from state or select first row (without stealing focus)
        const savedLineNumber = ${this.state.selectedLineNumber ?? "null"};
        let initialIndex = 0;
        if (savedLineNumber !== null) {
            const idx = rows.findIndex(r => parseInt(r.dataset.line) === savedLineNumber);
            if (idx >= 0) {
                initialIndex = idx;
            }
        }
        if (rows.length > 0) {
            selectRow(initialIndex, false);
        }
    </script>
</body>
</html>`;
  }

  private getErrorHtml(error: string): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Reconcile Error</title>
    <style>
        body {
            font-family: var(--vscode-font-family);
            color: var(--vscode-errorForeground);
            background-color: var(--vscode-editor-background);
            padding: 20px;
        }
        .error {
            padding: 15px;
            background-color: var(--vscode-inputValidation-errorBackground);
            border: 1px solid var(--vscode-inputValidation-errorBorder);
            border-radius: 3px;
        }
    </style>
</head>
<body>
    <div class="error">
        <strong>Error:</strong> ${this.escapeHtml(error)}
    </div>
</body>
</html>`;
  }

  private escapeHtml(text: string): string {
    const map: { [key: string]: string } = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;",
    };
    return text.replace(/[&<>"']/g, (m) => map[m]);
  }
}
/* c8 ignore stop */
