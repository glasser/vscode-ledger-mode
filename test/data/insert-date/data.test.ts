// Data-driven tests for the Insert Date command
// Each case runs the real command on input.ledger, answering its prompt
// with the date in config.yaml, and compares the document and the cursor.

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as sinon from "sinon";
import * as vscode from "vscode";
import * as yaml from "js-yaml";
import { planDateInsertion } from "../../../src/ledgerDates";
import { getTestCaseDirectories } from "../../testUtils";

interface InsertDateConfig {
  description: string;
  /** What is typed at the prompt. */
  date: string;
  /** The (0-based) line the cursor should end up on, after the date. */
  cursorLine: number;
}

suite("Insert Date Data Tests", () => {
  let sandbox: sinon.SinonSandbox;

  setup(() => {
    sandbox = sinon.createSandbox();
  });

  teardown(async () => {
    sandbox.restore();
    await vscode.commands.executeCommand(
      "workbench.action.revertAndCloseActiveEditor",
    );
  });

  for (const testCaseDir of getTestCaseDirectories("insert-date")) {
    const name = path.basename(testCaseDir);
    const read = (file: string) =>
      fs.readFileSync(path.join(testCaseDir, file), "utf8");

    test(name, async () => {
      const config = yaml.load(read("config.yaml")) as InsertDateConfig;
      const input = read("input.ledger");
      const expected = read("expected.ledger");

      const document = await vscode.workspace.openTextDocument({
        content: input,
        language: "ledger",
      });
      const editor = await vscode.window.showTextDocument(document);
      sandbox.stub(vscode.window, "showInputBox").resolves(config.date);

      await vscode.commands.executeCommand("ledger.insertDate");

      assert.strictEqual(document.getText(), expected, config.description);
      assert.strictEqual(editor.selection.active.line, config.cursorLine);
      assert.strictEqual(editor.selection.active.character, 11);
      assert.strictEqual(
        document.lineAt(config.cursorLine).text,
        `${config.date} `,
        "the cursor is on the new date's line",
      );

      // The plan itself says the same thing, without an editor
      const [year, month, day] = config.date.split("-").map(Number);
      const plan = planDateInsertion(input, new Date(year, month - 1, day));
      assert.strictEqual(plan.cursorLine, config.cursorLine);
    });
  }
});
