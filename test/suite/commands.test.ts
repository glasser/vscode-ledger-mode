// Tests for the commands the extension registers
// Each runs the real command against a real document; only the prompts and
// messages are stand-ins.

import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as sinon from "sinon";
import * as vscode from "vscode";
import { formatDateForLedger } from "../../src/ledgerDates";

const packageJson = JSON.parse(
  fs.readFileSync(path.join(__dirname, "../../../package.json"), "utf8"),
);
const COMMANDS: string[] = packageJson.contributes.commands.map(
  (c: { command: string }) => c.command,
);

suite("Commands", () => {
  let sandbox: sinon.SinonSandbox;
  let showError: sinon.SinonStub;
  let showInfo: sinon.SinonStub;
  let inputBox: sinon.SinonStub;

  async function open(content: string, language = "ledger") {
    const document = await vscode.workspace.openTextDocument({
      content,
      language,
    });
    return vscode.window.showTextDocument(document);
  }

  suiteSetup(async () => {
    const extension = vscode.extensions.getExtension("glasser.ledger-mode");
    if (extension && !extension.isActive) {
      await extension.activate();
    }
  });

  setup(() => {
    sandbox = sinon.createSandbox();
    showError = sandbox.stub(vscode.window, "showErrorMessage");
    showInfo = sandbox.stub(vscode.window, "showInformationMessage");
    inputBox = sandbox.stub(vscode.window, "showInputBox");
  });

  teardown(async () => {
    sandbox.restore();
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  });

  test("every command in package.json is registered", async () => {
    const registered = await vscode.commands.getCommands();
    assert.ok(COMMANDS.length >= 8);
    for (const command of COMMANDS) {
      assert.ok(registered.includes(command), `${command} is not registered`);
    }
  });

  for (const command of COMMANDS) {
    test(`${command} needs an active ledger file`, async () => {
      const editor = await open("2024-01-01 Not a ledger file", "plaintext");

      await vscode.commands.executeCommand(command);

      assert.deepStrictEqual(showError.firstCall.args, [
        "No active Ledger file",
      ]);
      assert.strictEqual(inputBox.callCount, 0);
      assert.strictEqual(
        editor.document.getText(),
        "2024-01-01 Not a ledger file",
      );
    });
  }

  test("commands say so when there is no editor at all", async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    await vscode.commands.executeCommand("ledger.sortFile");
    assert.deepStrictEqual(showError.firstCall.args, ["No active Ledger file"]);
  });

  suite("Sort File", () => {
    test("sorts and formats the file", async () => {
      const editor = await open(
        "2024-02-01 Bakery\n Assets:Checking  $1\n\n2024-01-01 Market\n Assets:Checking  $2\n",
      );

      await vscode.commands.executeCommand("ledger.sortFile");

      const text = editor.document.getText();
      assert.ok(text.indexOf("Market") < text.indexOf("Bakery"), text);
      assert.deepStrictEqual(showInfo.firstCall.args, [
        "Ledger file sorted and formatted",
      ]);
    });

    test("says when there is nothing to do", async () => {
      const editor = await open("2024-01-01 Market\n");
      await vscode.commands.executeCommand("ledger.sortFile");

      assert.strictEqual(editor.document.getText(), "2024-01-01 Market\n");
      assert.deepStrictEqual(showInfo.firstCall.args, [
        "Ledger file is already sorted",
      ]);
    });
  });

  suite("Insert Date", () => {
    test("inserts today when the prompt is left empty", async () => {
      const editor = await open("");
      inputBox.resolves("");

      await vscode.commands.executeCommand("ledger.insertDate");

      assert.strictEqual(
        editor.document.getText(),
        `${formatDateForLedger(new Date())}\n`,
      );
    });

    test("does nothing when the prompt is cancelled", async () => {
      const editor = await open("2024-01-01 Market\n");
      inputBox.resolves(undefined);

      await vscode.commands.executeCommand("ledger.insertDate");

      assert.strictEqual(editor.document.getText(), "2024-01-01 Market\n");
      assert.strictEqual(showError.callCount, 0);
    });

    test("refuses a date it can't understand", async () => {
      const editor = await open("2024-01-01 Market\n");
      inputBox.resolves("gibberish");

      await vscode.commands.executeCommand("ledger.insertDate");

      assert.strictEqual(editor.document.getText(), "2024-01-01 Market\n");
      assert.deepStrictEqual(showError.firstCall.args, [
        "Failed to insert date: Error: Invalid date format",
      ]);
    });

    test("previews what the input means while typing", async () => {
      await open("");
      inputBox.resolves(undefined);
      await vscode.commands.executeCommand("ledger.insertDate");
      const validate = inputBox.firstCall.args[0].validateInput;

      const today = formatDateForLedger(new Date()).trim();
      const empty = validate("  ");
      assert.strictEqual(
        empty.severity,
        vscode.InputBoxValidationSeverity.Info,
      );
      assert.ok(empty.message.startsWith(`Will insert: ${today} (`));

      assert.deepStrictEqual(validate("2024-01-15"), {
        severity: vscode.InputBoxValidationSeverity.Info,
        message: "Will insert: 2024-01-15 (Monday)",
      });

      const bad = validate("gibberish");
      assert.strictEqual(bad.severity, vscode.InputBoxValidationSeverity.Error);
      assert.ok(bad.message.startsWith("Invalid date format. Try "));
    });
  });

  suite("Generate Recurring Transactions", () => {
    const TEMPLATE =
      "2024-01-10 Rent  ; RECUR:1m\n    Expenses:Rent  $1,000.00\n    Assets:Checking\n";

    test("generates up to the date given", async () => {
      const editor = await open(TEMPLATE);
      inputBox.resolves("2024-03-20");

      await vscode.commands.executeCommand(
        "ledger.generateRecurringTransactions",
      );

      const text = editor.document.getText();
      assert.strictEqual(text.match(/^\d{4}-\d{2}-\d{2} Rent/gm)?.length, 3);
      assert.ok(text.includes("2024-03-10 Rent  ; RECUR:1m"));
      assert.deepStrictEqual(showInfo.firstCall.args, [
        "Recurring transactions generated successfully",
      ]);
    });

    test("defaults to two months from today", async () => {
      const lastMonth = new Date();
      lastMonth.setDate(1);
      lastMonth.setMonth(lastMonth.getMonth() - 1);
      const editor = await open(
        `${formatDateForLedger(lastMonth)}Rent  ; RECUR:1m\n    Expenses:Rent  $1,000.00\n    Assets:Checking\n`,
      );
      inputBox.resolves("");

      await vscode.commands.executeCommand(
        "ledger.generateRecurringTransactions",
      );

      // The 1st of last month, this month, next month and the one after
      // (the last only if today is at least the 1st, which it always is)
      const dates = editor.document.getText().match(/^\d{4}-\d{2}-\d{2} /gm)!;
      assert.strictEqual(dates.length, 4);

      const preview = inputBox.firstCall.args[0].validateInput("");
      assert.ok(preview.message.startsWith("Will generate up to: "));
    });

    test("says when there is nothing to generate", async () => {
      const editor = await open("2024-01-10 Rent\n    Assets:Checking  $1\n");
      inputBox.resolves("2024-03-20");

      await vscode.commands.executeCommand(
        "ledger.generateRecurringTransactions",
      );

      assert.strictEqual(
        editor.document.getText(),
        "2024-01-10 Rent\n    Assets:Checking  $1\n",
      );
      assert.deepStrictEqual(showInfo.firstCall.args, [
        "No recurring transactions found or all are already up to date",
      ]);
    });

    test("does nothing when the prompt is cancelled", async () => {
      const editor = await open(TEMPLATE);
      inputBox.resolves(undefined);

      await vscode.commands.executeCommand(
        "ledger.generateRecurringTransactions",
      );

      assert.strictEqual(editor.document.getText(), TEMPLATE);
      assert.strictEqual(showInfo.callCount, 0);
    });

    test("reports a template it can't use", async () => {
      const editor = await open(TEMPLATE.replace("RECUR:1m", "RECUR:0m"));
      inputBox.resolves("2024-03-20");

      await vscode.commands.executeCommand(
        "ledger.generateRecurringTransactions",
      );

      assert.deepStrictEqual(showError.firstCall.args, [
        'Failed to generate recurring transactions: Error: RECUR period on line 1 must be at least 1 (found "0m")',
      ]);
      assert.ok(editor.document.getText().includes("RECUR:0m"));
    });
  });

  suite("Complete Transaction", () => {
    test("completes from an earlier transaction and says so", async () => {
      const editor = await open(
        "2024-01-01 Market\n    Expenses:Groceries  $5.00\n    Assets:Checking\n\n2024-01-02 Market",
      );
      const end = new vscode.Position(4, 17);
      editor.selection = new vscode.Selection(end, end);

      await vscode.commands.executeCommand("ledger.completeTransaction");

      assert.strictEqual(
        editor.document.getText().match(/Expenses:Groceries/g)?.length,
        2,
      );
      assert.deepStrictEqual(showInfo.lastCall.args, ["Transaction completed"]);
    });

    test("stays quiet about success when there was nothing to complete from", async () => {
      const editor = await open("2024-01-02 Nowhere Seen Before");
      const end = new vscode.Position(0, 30);
      editor.selection = new vscode.Selection(end, end);

      await vscode.commands.executeCommand("ledger.completeTransaction");

      assert.strictEqual(
        editor.document.getText(),
        "2024-01-02 Nowhere Seen Before",
      );
      assert.ok(
        !showInfo.getCalls().some((c) => c.args[0] === "Transaction completed"),
      );
    });
  });

  test("Jump to Now moves the cursor to where today goes", async () => {
    const editor = await open(
      "2001-01-01 Long Ago\n    Assets:Checking  $1\n\n2999-01-01 Far Off\n    Assets:Checking  $1\n",
    );

    await vscode.commands.executeCommand("ledger.jumpToNow");

    assert.strictEqual(editor.selection.active.line, 2);
    assert.deepStrictEqual(showInfo.firstCall.args, [
      "Jumped to current date position",
    ]);
  });

  test("Toggle Reconciliation marks the transaction under the cursor", async () => {
    const editor = await open("2024-01-01 Market\n    Assets:Checking  $1\n");

    await vscode.commands.executeCommand("ledger.toggleReconciliation");

    assert.strictEqual(
      editor.document.getText(),
      "2024-01-01 * Market\n    Assets:Checking  $1\n",
    );
  });

  test("Show Balance Report opens a report for the file", async function () {
    this.timeout(10000);
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-commands-"));
    const filePath = path.join(tempDir, "books.ledger");
    fs.writeFileSync(
      filePath,
      "2024-01-01 Market\n    Expenses:Groceries  $5.00\n    Assets:Checking\n",
    );
    const panel = {
      onDidDispose: sandbox.stub(),
      webview: { onDidReceiveMessage: sandbox.stub(), html: "" },
      title: "",
      reveal: sandbox.stub(),
    };
    sandbox.stub(vscode.window, "createWebviewPanel").returns(panel as any);
    try {
      const document = await vscode.workspace.openTextDocument(filePath);
      await vscode.window.showTextDocument(document);

      await vscode.commands.executeCommand("ledger.showBalanceReport");

      assert.ok(panel.webview.html.includes("Checking"), panel.webview.html);
      assert.ok(panel.title.startsWith("Balance: books.ledger"));
    } finally {
      // The extension's own provider owns this panel; let it go
      panel.onDidDispose.lastCall?.args[0]();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
