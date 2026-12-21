// Opens a file in the editor at a given line
// Shared by the webview panels, which link to places in ledger files

import * as vscode from "vscode";

/**
 * Shows `filePath` with the cursor on `line` (0-based), reusing the editor
 * the file is already visible in. With `preserveFocus`, focus stays where
 * it is (for example in a webview).
 */
export async function showFileAtLine(
  filePath: string,
  line: number,
  options: { preserveFocus?: boolean } = {},
): Promise<void> {
  const uri = vscode.Uri.file(filePath);
  const document = await vscode.workspace.openTextDocument(uri);
  const existingEditor = vscode.window.visibleTextEditors.find(
    (e) => e.document.uri.toString() === uri.toString(),
  );
  const editor = await vscode.window.showTextDocument(document, {
    viewColumn: existingEditor?.viewColumn ?? vscode.ViewColumn.One,
    preserveFocus: options.preserveFocus ?? false,
  });

  const position = new vscode.Position(line, 0);
  editor.selection = new vscode.Selection(position, position);
  editor.revealRange(
    new vscode.Range(position, position),
    vscode.TextEditorRevealType.InCenter,
  );
}
