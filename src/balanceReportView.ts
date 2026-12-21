// Provides a webview panel for displaying balance reports
// Auto-updates when the source ledger file changes

import * as vscode from "vscode";
import {
  LedgerCli,
  BalanceReporter,
  failureText,
  BalanceReportResult,
  priceDbPathFor,
} from "./ledgerCli";
import * as path from "path";
import * as fs from "fs";
import { ANSI_COLORS_CSS } from "./ansiColorsCss";
import { CoalescingTask } from "./coalesce";
import { errorPageHtml, escapeHtml } from "./ledgerErrorHtml";
import { showFileAtLine } from "./editorNavigation";

export class BalanceReportViewProvider {
  private panel: vscode.WebviewPanel | undefined;
  private balanceReporter: BalanceReporter;
  private currentFilePath: string | undefined;
  private fileWatcher: vscode.FileSystemWatcher | undefined;
  private priceDbWatcher: vscode.FileSystemWatcher | undefined;
  // File-change bursts merge into a single ledger run.
  private readonly updateTask = new CoalescingTask(() => this.runUpdate());

  constructor(
    private context: vscode.ExtensionContext,
    balanceReporter?: BalanceReporter,
  ) {
    this.balanceReporter = balanceReporter || new LedgerCli();
  }

  async show(filePath: string) {
    this.currentFilePath = filePath;

    const priceDbPath = priceDbPathFor(filePath);

    if (this.panel) {
      // Running the command again brings the existing report forward.
      this.panel.reveal(undefined, true);
    } else {
      this.panel = vscode.window.createWebviewPanel(
        "ledgerBalanceReport",
        "Ledger Balance Report",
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

      // Handle messages from the webview
      this.panel.webview.onDidReceiveMessage(
        (message) => {
          if (message.command === "openFile") {
            void this.openFileAtLine(message.filePath, message.lineNumber);
          }
        },
        undefined,
        this.context.subscriptions,
      );
    }

    // Set up file watcher for auto-updates
    this.setupFileWatcher(filePath, priceDbPath);

    // Initial update
    await this.updateReport();
  }

  private setupFileWatcher(filePath: string, priceDbPath: string) {
    // Dispose existing watchers
    this.disposeWatcher();

    // Create new watcher for the ledger file
    const uri = vscode.Uri.file(filePath);
    this.fileWatcher = vscode.workspace.createFileSystemWatcher(uri.fsPath);

    // Watch for changes, creates, and deletes
    this.fileWatcher.onDidChange(() => this.updateReport());
    this.fileWatcher.onDidCreate(() => this.updateReport());
    this.fileWatcher.onDidDelete(() => {
      if (this.panel) {
        this.panel.webview.html = this.getErrorHtml("Ledger file was deleted");
      }
    });

    this.context.subscriptions.push(this.fileWatcher);

    // Also watch the price database file if it exists
    if (fs.existsSync(priceDbPath)) {
      const priceDbUri = vscode.Uri.file(priceDbPath);
      this.priceDbWatcher = vscode.workspace.createFileSystemWatcher(
        priceDbUri.fsPath,
      );

      // Watch for changes to the price database
      this.priceDbWatcher.onDidChange(() => this.updateReport());
      this.priceDbWatcher.onDidCreate(() => this.updateReport());
      this.priceDbWatcher.onDidDelete(() => this.updateReport());

      this.context.subscriptions.push(this.priceDbWatcher);
    }
  }

  private disposeWatcher() {
    if (this.fileWatcher) {
      this.fileWatcher.dispose();
      this.fileWatcher = undefined;
    }
    if (this.priceDbWatcher) {
      this.priceDbWatcher.dispose();
      this.priceDbWatcher = undefined;
    }
  }

  updateReport(): Promise<void> {
    return this.updateTask.request();
  }

  private async runUpdate() {
    if (!this.panel || !this.currentFilePath) {
      return;
    }

    try {
      const result = await this.balanceReporter.getBalanceReport(
        this.currentFilePath,
      );
      this.panel.webview.html = this.getReportHtml(result);

      // Update title with timestamp
      const fileName = path.basename(this.currentFilePath);
      const time = new Date().toLocaleTimeString();
      this.panel.title = `Balance: ${fileName} (${time})`;
    } catch (error) {
      this.panel.webview.html = this.getErrorHtml(failureText(error));
    }
  }

  getReportHtml(result: BalanceReportResult): string {
    const htmlReport = this.ansiToHtml(result.report);
    const escapedCommand = escapeHtml(result.command);

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Balance Report</title>
    <style>
        body {
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
            margin: 0;
            padding: 15px;
        }
        pre {
            font-family: var(--vscode-editor-font-family);
            font-size: var(--vscode-editor-font-size);
            margin: 0;
            white-space: pre;
            overflow-x: auto;
        }
        .header {
            color: var(--vscode-textLink-foreground);
            margin-bottom: 10px;
            font-size: 0.9em;
            opacity: 0.8;
        }
        .timestamp {
            float: right;
        }
        .copy-command {
            cursor: pointer;
            text-decoration: underline;
            margin-left: 10px;
        }
        .copy-command:hover {
            opacity: 1;
        }
        /* ANSI color mappings from shared CSS */
        ${ANSI_COLORS_CSS}
    </style>
</head>
<body>
    <div class="header">
        Balance Report <span id="copy-link" class="copy-command" data-command="${escapedCommand}" title="${escapedCommand}">[copy command]</span> <span class="timestamp">Auto-updating</span>
    </div>
    <pre>${htmlReport}</pre>
    <script>
        const copyLink = document.getElementById('copy-link');
        copyLink.addEventListener('click', () => {
            navigator.clipboard.writeText(copyLink.dataset.command).then(() => {
                const original = copyLink.textContent;
                copyLink.textContent = 'Copied!';
                setTimeout(() => { copyLink.textContent = original; }, 1500);
            });
        });
    </script>
</body>
</html>`;
  }

  private getErrorHtml(error: string): string {
    return errorPageHtml("Balance Report Error", error);
  }

  private async openFileAtLine(filePath: string, lineNumber: string) {
    try {
      // VSCode uses 0-based line numbers
      await showFileAtLine(filePath, parseInt(lineNumber, 10) - 1);
    } catch (error) {
      vscode.window.showErrorMessage(`Failed to open file: ${error}`);
    }
  }

  ansiToHtml(text: string): string {
    // First escape HTML special characters
    const html = escapeHtml(text);

    // Convert ANSI color codes to HTML spans
    // Map of ANSI codes to CSS classes
    const colorMap: { [key: string]: string } = {
      "30": "ansi-black",
      "31": "ansi-red",
      "32": "ansi-green",
      "33": "ansi-yellow",
      "34": "ansi-blue",
      "35": "ansi-magenta",
      "36": "ansi-cyan",
      "37": "ansi-white",
    };

    // Process ANSI codes - handle color codes and resets
    let result = "";
    let lastIndex = 0;
    const regex = /\x1b\[(\d+)m/g;
    let match;
    let openSpan = false;
    let currentClass = "";

    while ((match = regex.exec(html)) !== null) {
      // Add text before this match
      result += html.slice(lastIndex, match.index);

      const code = match[1];
      if (code === "0") {
        // Reset code - close any open span
        if (openSpan) {
          result += "</span>";
          openSpan = false;
        }
      } else if (colorMap[code]) {
        // Color code - close previous span if open, then open new one
        if (openSpan) {
          result += "</span>";
        }
        currentClass = colorMap[code];
        result += `<span class="${currentClass}">`;
        openSpan = true;
      }

      lastIndex = match.index + match[0].length;
    }

    // Add remaining text
    result += html.slice(lastIndex);

    // Close any unclosed span
    if (openSpan) {
      result += "</span>";
    }

    return result;
  }
}
