// Tests that the extension is wired into VSCode

import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";

suite("Extension Integration Tests", () => {
  test("activates", async () => {
    const extension = vscode.extensions.getExtension("glasser.ledger-mode");
    assert.ok(extension, "the extension is installed in the test host");
    await extension.activate();
    assert.ok(extension.isActive);
  });

  test("registers the ledger language", async () => {
    const languages = await vscode.languages.getLanguages();
    assert.ok(languages.includes("ledger"));
  });

  for (const extension of [".ledger", ".rec"]) {
    test(`treats ${extension} files as ledger files`, async () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-ext-"));
      try {
        const filePath = path.join(tempDir, `books${extension}`);
        fs.writeFileSync(filePath, "2024-01-01 Market\n Assets:Checking  $1\n");
        const document = await vscode.workspace.openTextDocument(filePath);
        assert.strictEqual(document.languageId, "ledger");
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });
  }
});
