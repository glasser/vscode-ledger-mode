// Visual "now" marker for ledger files
// Shows where current date would go without modifying file content

import * as vscode from "vscode";
import { findDatePosition, msUntilNextDay } from "./ledgerDates";

/** How long typing must pause before the marker is placed again. */
const TYPING_DEBOUNCE_MS = 150;

export class NowMarkerProvider {
  private decorationType: vscode.TextEditorDecorationType;
  private disposables: vscode.Disposable[] = [];
  private typingTimer: NodeJS.Timeout | undefined;
  private midnightTimer: NodeJS.Timeout | undefined;

  /** @param today - what day it is (replaced in tests) */
  constructor(private today: () => Date = () => new Date()) {
    // Create decoration type for the "now" marker.
    // The label gets its own foreground/background pair (designed by VSCode
    // to be legible together in every theme) rather than relying on the
    // whole-line tint, which is nearly transparent in light themes and made
    // a hardcoded white label invisible.
    this.decorationType = vscode.window.createTextEditorDecorationType({
      before: {
        contentText: " → NOW ",
        color: new vscode.ThemeColor("statusBarItem.warningForeground"),
        backgroundColor: new vscode.ThemeColor(
          "statusBarItem.warningBackground",
        ),
        fontWeight: "bold",
        margin: "0 8px 0 0",
      },
      backgroundColor: new vscode.ThemeColor("gauge.warningBackground"),
      isWholeLine: true,
      rangeBehavior: vscode.DecorationRangeBehavior.OpenOpen,
    });

    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor(() => {
        this.updateDecorations();
      }),

      // Finding the position reads the whole file, so while typing wait
      // for a pause. Until then VSCode moves the marker with its line.
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document === vscode.window.activeTextEditor?.document) {
          clearTimeout(this.typingTimer);
          this.typingTimer = setTimeout(
            () => this.updateDecorations(),
            TYPING_DEBOUNCE_MS,
          );
        }
      }),
    );

    this.updateDecorations();
    this.scheduleMidnightUpdate();
  }

  // "Now" moves when the day changes, even if nothing else happens.
  private scheduleMidnightUpdate(): void {
    this.midnightTimer = setTimeout(
      () => {
        this.updateDecorations();
        this.scheduleMidnightUpdate();
      },
      // A little past midnight, so the clock has certainly rolled over
      msUntilNextDay(this.today()) + 1000,
    );
    // Never keep the process alive just for this
    this.midnightTimer.unref();
  }

  /** Places the marker in the active editor, if it shows a ledger file. */
  updateDecorations(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== "ledger") {
      return;
    }

    const line = this.findNowPosition(editor.document);
    editor.setDecorations(this.decorationType, [
      { range: new vscode.Range(line, 0, line, 0) },
    ]);
  }

  /** The line today's transactions would start on (the last line at most). */
  findNowPosition(document: vscode.TextDocument): number {
    const position = findDatePosition(document.getText(), this.today());
    return Math.min(position, document.lineCount - 1);
  }

  public jumpToNow(editor: vscode.TextEditor): void {
    const position = new vscode.Position(
      this.findNowPosition(editor.document),
      0,
    );
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(
      new vscode.Range(position, position),
      vscode.TextEditorRevealType.InCenter,
    );
    vscode.window.showInformationMessage("Jumped to current date position");
  }

  public dispose(): void {
    clearTimeout(this.typingTimer);
    clearTimeout(this.midnightTimer);
    this.decorationType.dispose();
    this.disposables.forEach((d) => d.dispose());
  }
}
