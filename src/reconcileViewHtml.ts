// Builds the HTML of the reconcile view
// Pure: everything shown comes from the state passed in

import { ReconciliationEntry } from "./reconcileLedgerInterface";
import { parseBalance, formatBalance } from "./reconcileBalanceParser";
import { escapeHtml } from "./ledgerErrorHtml";

export interface ReconcileState {
  account: string;
  targetBalance: number | null;
  transactions: ReconciliationEntry[];
  clearedPendingBalance: string;
  lastClearedTransaction: ReconciliationEntry | null;
  filePath: string;
  reverseOrder: boolean;
  selectedLineNumber: number | null;
}

/** The transactions in the order the view shows them. */
export function displayedTransactions(
  state: ReconcileState,
): ReconciliationEntry[] {
  return state.reverseOrder
    ? [...state.transactions].reverse()
    : state.transactions;
}

// Everything that comes from the ledger file (payees, amounts, check codes,
// account names) is escaped: it is the user's text, not markup.
export function reconcileHtml(state: ReconcileState): string {
  const {
    account,
    targetBalance,
    clearedPendingBalance,
    lastClearedTransaction,
    selectedLineNumber,
  } = state;

  // Calculate delta if target is set
  let deltaHtml = "";
  if (targetBalance !== null) {
    const delta = targetBalance - parseBalance(clearedPendingBalance);
    const deltaClass = Math.abs(delta) < 0.01 ? "delta-zero" : "delta-nonzero";
    deltaHtml = `<span class="${deltaClass}">Delta: ${formatBalance(delta)}</span>`;
  }

  const displayTransactions = displayedTransactions(state);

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
          <td class="date">${escapeHtml(lastClearedTransaction.date)}</td>
          <td class="check">${escapeHtml(lastClearedTransaction.checkCode)}</td>
          <td class="amount">${escapeHtml(lastClearedPosting?.amount ?? "")}</td>
          <td class="description">${escapeHtml(lastClearedTransaction.description)}</td>
        </tr>
      `;
  } else {
    rows = displayTransactions
      .map((tx) =>
        tx.accountPostings
          .map((posting) => {
            const statusIcon = posting.status === "!" ? "!" : "·";
            const rowClass = posting.status === "!" ? "pending" : "";
            return `
              <tr class="${rowClass}" data-line="${posting.lineNumber}" data-status="${posting.status}" tabindex="0">
                <td class="status">${statusIcon}</td>
                <td class="line">${tx.lineNumber}</td>
                <td class="date">${escapeHtml(tx.date)}</td>
                <td class="check">${escapeHtml(tx.checkCode)}</td>
                <td class="amount">${escapeHtml(posting.amount)}</td>
                <td class="description">${escapeHtml(tx.description)}</td>
              </tr>
            `;
          })
          .join(""),
      )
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
            <span>Account: <strong>${escapeHtml(account)}</strong></span>
            <span>Target: <strong class="clickable" data-command="setTarget">${targetBalance !== null ? formatBalance(targetBalance) : "(not set)"}</strong></span>
        </div>
        <div class="info-row">
            <span>Cleared+Pending: <strong>${escapeHtml(clearedPendingBalance)}</strong></span>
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
        <button data-command="toggleAll">! Toggle All</button>
        <button data-command="reconcileAll">C Clear All !</button>
        <button data-command="setTarget">T Set Target</button>
        <button data-command="toggleSort">S Reverse Sort</button>
        <button data-command="switchAccount">A Switch Account</button>
        <button data-command="refresh">R Refresh</button>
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

        // Buttons (and the target balance) name the command they send.
        function send(command) {
            vscode.postMessage({ command: command });
        }
        document.querySelectorAll('[data-command]').forEach((element) => {
            element.addEventListener('click', () => send(element.dataset.command));
        });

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
            else if (e.key === '!') send('toggleAll');
            else if (e.key === 'c' || e.key === 'C') send('reconcileAll');
            else if (e.key === 't' || e.key === 'T') send('setTarget');
            else if (e.key === 's' || e.key === 'S') send('toggleSort');
            else if (e.key === 'a' || e.key === 'A') send('switchAccount');
            else if (e.key === 'r' || e.key === 'R') send('refresh');
        });

        // Restore selection from state or select first row (without stealing focus)
        const savedLineNumber = ${selectedLineNumber ?? "null"};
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
