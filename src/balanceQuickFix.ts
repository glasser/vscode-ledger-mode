// Provides quick fixes for small balance errors in transactions
// Adds a rounding posting when transactions are off by less than $1

import * as vscode from "vscode";
import { splitLines, transactionEnd, transactionStart } from "./ledgerSyntax";

export class BalanceQuickFixProvider implements vscode.CodeActionProvider {
  public static readonly providedCodeActionKinds = [
    vscode.CodeActionKind.QuickFix,
  ];

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] | undefined {
    // Only provide quick fixes for diagnostics
    const diagnostics = context.diagnostics.filter(
      (diagnostic) => diagnostic.source === "ledger",
    );

    const codeActions: vscode.CodeAction[] = [];

    for (const diagnostic of diagnostics) {
      // Check if this is a balance error with an amount
      // Handles formats like: $0.50, -$0.25, $-0.05
      const match = diagnostic.message.match(
        /Transaction does not balance \(off by ((?:[+-]?\$[+-]?|\$?[+-])[\d,]+\.?\d*)\)/,
      );

      if (match) {
        const offByAmount = this.parseAmount(match[1]);
        if (offByAmount !== null && Math.abs(offByAmount) < 1.0) {
          const fix = this.createRoundingFix(document, diagnostic, offByAmount);
          if (fix) {
            codeActions.push(fix);
          }
        }
      }
    }

    return codeActions;
  }

  private parseAmount(amountStr: string): number | null {
    // Remove dollar sign and commas, handle negative amounts
    const cleanAmount = amountStr.replace(/[$,]/g, "").trim();
    const amount = parseFloat(cleanAmount);
    return isNaN(amount) ? null : amount;
  }

  private createRoundingFix(
    document: vscode.TextDocument,
    diagnostic: vscode.Diagnostic,
    offByAmount: number,
  ): vscode.CodeAction | undefined {
    // Find the transaction that has the error
    const lines = splitLines(document.getText());
    const start = transactionStart(lines, diagnostic.range.start.line);
    if (start === -1) {
      return undefined;
    }
    const end = transactionEnd(lines, start);

    // Create the rounding posting with the opposite amount
    const roundingAmount = -offByAmount;
    const formattedAmount = this.formatAmount(roundingAmount);
    const roundingPosting = ` Expenses:Personal:Rounding                           ${formattedAmount}`;

    // Add it as a new line after the transaction's last line. Inserting at
    // the end of that line (rather than the start of the next) also works
    // when the transaction is the last thing in a file with no final newline.
    const insertPosition = new vscode.Position(end, lines[end].length);

    const fix = new vscode.CodeAction(
      `Add rounding posting of ${formattedAmount}`,
      vscode.CodeActionKind.QuickFix,
    );
    fix.edit = new vscode.WorkspaceEdit();
    fix.edit.insert(document.uri, insertPosition, "\n" + roundingPosting);
    fix.diagnostics = [diagnostic];
    fix.isPreferred = true;

    return fix;
  }

  private formatAmount(amount: number): string {
    // Format the amount with dollar sign and two decimal places
    const sign = amount < 0 ? "-" : "";
    const absAmount = Math.abs(amount);
    return `${sign}$${absAmount.toFixed(2)}`;
  }
}
