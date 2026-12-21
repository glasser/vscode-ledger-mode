// Toggles the reconciliation status of the transaction or posting under the
// cursor. The rules for what the markers become live in transactionStatus.ts.

import * as vscode from "vscode";
import {
  parseHeader,
  splitLines,
  transactionEnd,
  transactionStart,
} from "./ledgerSyntax";
import { toggleHeader, togglePosting } from "./transactionStatus";

export class ReconciliationToggler {
  static async toggleAtCursor(editor: vscode.TextEditor): Promise<void> {
    const document = editor.document;
    const lines = splitLines(document.getText());
    const cursor = editor.selection.active.line;

    const start = transactionStart(lines, cursor);
    if (start === -1) {
      return;
    }
    const end = transactionEnd(lines, start);
    const before = lines.slice(start, end + 1);

    if (!parseHeader(before[0])) {
      vscode.window.showWarningMessage(
        "Can't toggle reconciliation: unrecognised transaction header",
      );
      return;
    }

    const after =
      cursor === start
        ? toggleHeader(before)
        : togglePosting(before, cursor - start);
    if (!after) {
      return;
    }

    await editor.edit((editBuilder) => {
      for (let i = 0; i < after.length; i++) {
        if (after[i] !== before[i]) {
          editBuilder.replace(document.lineAt(start + i).range, after[i]);
        }
      }
    });
  }
}
