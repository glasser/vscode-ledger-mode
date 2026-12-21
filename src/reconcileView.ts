// WebView panel for reconciliation UI
// Displays uncleared transactions and allows toggling status

import * as vscode from "vscode";
import * as path from "path";
import { failureText } from "./ledgerCli";
import { ReconcileLedgerInterface } from "./reconcileLedgerInterface";
import { ReconcileFileEditor } from "./reconcileFileEditor";
import { parseBalance, formatBalance } from "./reconcileBalanceParser";
import { CoalescingTask } from "./coalesce";
import { errorPageHtml } from "./ledgerErrorHtml";
import { showFileAtLine } from "./editorNavigation";
import {
  ReconcileState,
  displayedTransactions,
  reconcileHtml,
} from "./reconcileViewHtml";

type Status = "" | "!" | "*";

/** The line of a failure that says what is wrong: ledger puts it last. */
function failureSummary(error: unknown): string {
  return failureText(error).trim().split("\n").pop()!;
}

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
  warmCache(filePath: string): Promise<void> {
    return this.refreshAccountCache(filePath);
  }

  private async getAccounts(filePath: string): Promise<string[]> {
    const cached = this.accountCacheByFile.get(filePath);
    if (cached) {
      return cached;
    }
    const accounts = await new ReconcileLedgerInterface(filePath).getAccounts();
    this.accountCacheByFile.set(filePath, accounts);
    return accounts;
  }

  /**
   * Reloads the account list in the background. While the file has an error
   * the previous list stays in use.
   */
  private refreshAccountCache(filePath: string): Promise<void> {
    let task = this.accountCacheTasks.get(filePath);
    if (!task) {
      task = new CoalescingTask(async () => {
        try {
          const accounts = await new ReconcileLedgerInterface(
            filePath,
          ).getAccounts();
          this.accountCacheByFile.set(filePath, accounts);
        } catch {
          // Keep the previous list.
        }
      });
      this.accountCacheTasks.set(filePath, task);
    }
    return task.request();
  }

  /** Asks which account to reconcile. Undefined if none was chosen. */
  private async pickAccount(filePath: string): Promise<string | undefined> {
    let accounts: string[];
    try {
      accounts = await this.getAccounts(filePath);
    } catch (error) {
      vscode.window.showErrorMessage(
        `Can't list accounts: ledger failed on ${path.basename(filePath)}. ${failureSummary(error)}`,
      );
      return undefined;
    }

    if (accounts.length === 0) {
      vscode.window.showErrorMessage("No accounts found in ledger file");
      return undefined;
    }

    return vscode.window.showQuickPick(accounts, {
      placeHolder: "Select account to reconcile",
    });
  }

  async show(filePath: string, account?: string) {
    if (!account) {
      account = await this.pickAccount(filePath);
      if (!account) {
        return;
      }
    } else {
      // Pre-populate account cache in background for faster "switch account"
      void this.refreshAccountCache(filePath);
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

    if (this.panel) {
      // Running the command again brings the existing view forward.
      this.panel.reveal();
    } else {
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

    const reload = () => {
      void this.refreshAccountCache(filePath);
      return this.refresh();
    };
    this.fileWatcher.onDidChange(reload);
    this.fileWatcher.onDidCreate(reload);
    this.fileWatcher.onDidDelete(() => {
      if (this.panel) {
        this.panel.webview.html = errorPageHtml(
          "Reconcile Error",
          "Ledger file was deleted",
        );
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

      this.panel.webview.html = reconcileHtml(this.state);
      this.panel.title = `Reconcile: ${this.state.account}`;
    } catch (error) {
      // The file has a problem ledger can't get past. Say so, rather than
      // showing a list that looks complete but isn't. Saving a fix brings
      // the view back.
      this.state.transactions = [];
      this.panel.webview.html = errorPageHtml(
        "Reconcile Error",
        failureText(error),
      );
    }
  }

  /**
   * Status changes are written to the file on disk. If the file is open
   * with unsaved changes, writing would make the editor and the disk
   * disagree, so refuse and offer to save instead. Saving refreshes the
   * view; the user then repeats what they were doing.
   */
  private async refuseIfUnsaved(filePath: string): Promise<boolean> {
    const document = vscode.workspace.textDocuments.find(
      (doc) => doc.uri.fsPath === filePath && doc.isDirty,
    );
    if (!document) {
      return false;
    }
    const choice = await vscode.window.showWarningMessage(
      `${path.basename(filePath)} has unsaved changes. Save it before changing statuses in the reconcile view.`,
      "Save",
    );
    if (choice === "Save") {
      await document.save();
    }
    return true;
  }

  /** The line numbers of this account's postings that have `status`. */
  private postingLines(state: ReconcileState, status: Status): number[] {
    return state.transactions.flatMap((tx) =>
      tx.accountPostings
        .filter((posting) => posting.status === status)
        .map((posting) => posting.lineNumber),
    );
  }

  async handleMessage(message: { command: string; [key: string]: unknown }) {
    const state = this.state;
    if (!state || !this.panel) {
      return;
    }

    switch (message.command) {
      case "toggle": {
        if (await this.refuseIfUnsaved(state.filePath)) {
          return;
        }
        const lineNumber = message.lineNumber as number;
        const currentStatus = message.currentStatus as Status;
        const selectedIndex = message.selectedIndex as number;

        const success = new ReconcileFileEditor(
          state.filePath,
        ).updatePostingsStatus(
          [lineNumber],
          currentStatus,
          currentStatus === "" ? "!" : "",
        );

        if (!success) {
          vscode.window.showErrorMessage("Failed to toggle posting status");
          return;
        }
        // Move the selection to the next row (or stay, on the last one).
        const allPostings = displayedTransactions(state).flatMap((tx) =>
          tx.accountPostings.map((p) => p.lineNumber),
        );
        state.selectedLineNumber = allPostings[selectedIndex + 1] ?? lineNumber;
        // File watcher will trigger refresh
        break;
      }

      case "reconcileAll": {
        const pendingPostings = this.postingLines(state, "!");
        if (pendingPostings.length === 0) {
          vscode.window.showInformationMessage("No pending postings to clear");
          return;
        }
        if (await this.refuseIfUnsaved(state.filePath)) {
          return;
        }

        const confirm = await vscode.window.showQuickPick(["Yes", "No"], {
          placeHolder: `Clear ${pendingPostings.length} pending posting(s)?`,
        });
        if (confirm !== "Yes") {
          return;
        }

        const success = new ReconcileFileEditor(
          state.filePath,
        ).updatePostingsStatus(pendingPostings, "!", "*");
        if (!success) {
          vscode.window.showErrorMessage("Failed to clear pending postings");
        }
        break;
      }

      case "toggleAll": {
        // If any uncleared, mark all as pending; otherwise mark all as uncleared
        const unclearedPostings = this.postingLines(state, "");
        const pendingPostings = this.postingLines(state, "!");
        if (unclearedPostings.length + pendingPostings.length === 0) {
          return;
        }
        if (await this.refuseIfUnsaved(state.filePath)) {
          return;
        }

        const editor = new ReconcileFileEditor(state.filePath);
        const success =
          unclearedPostings.length > 0
            ? editor.updatePostingsStatus(unclearedPostings, "", "!")
            : editor.updatePostingsStatus(pendingPostings, "!", "");
        if (!success) {
          vscode.window.showErrorMessage("Failed to toggle posting statuses");
        }
        break;
      }

      case "openInEditor":
        await showFileAtLine(
          state.filePath,
          (message.lineNumber as number) - 1,
        );
        break;

      case "scrollToLine":
        // Show the line without taking focus from the webview
        await showFileAtLine(
          state.filePath,
          (message.lineNumber as number) - 1,
          { preserveFocus: true },
        );
        break;

      case "openFile":
        // A file location clicked on the error page
        await showFileAtLine(
          message.filePath as string,
          parseInt(message.lineNumber as string, 10) - 1,
        );
        break;

      case "setTarget": {
        const input = await vscode.window.showInputBox({
          prompt: "Enter target balance (e.g., $1,234.56)",
          value:
            state.targetBalance !== null
              ? formatBalance(state.targetBalance)
              : "",
        });

        if (input !== undefined) {
          try {
            state.targetBalance = parseBalance(input);
            this.panel.webview.html = reconcileHtml(state);
          } catch {
            vscode.window.showErrorMessage("Invalid balance format");
          }
        }
        break;
      }

      case "switchAccount": {
        const selectedAccount = await this.pickAccount(state.filePath);
        if (selectedAccount) {
          state.account = selectedAccount;
          state.targetBalance = null;
          await this.refresh();
        }
        break;
      }

      case "refresh":
        await this.refresh();
        break;

      case "toggleSort":
        state.reverseOrder = !state.reverseOrder;
        this.panel.webview.html = reconcileHtml(state);
        break;

      case "selectionChanged":
        state.selectedLineNumber = message.lineNumber as number;
        break;
    }
  }
}
