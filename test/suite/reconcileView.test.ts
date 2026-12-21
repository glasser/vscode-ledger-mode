// Tests for the reconcile view
// The webview panel and file watcher are stand-ins; ledger, the files and
// the editor are real.

import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as sinon from "sinon";
import * as vscode from "vscode";
import { ReconcileViewProvider } from "../../src/reconcileView";
import { ReconcileState, reconcileHtml } from "../../src/reconcileViewHtml";

const LEDGER = `2024-01-01 * Opening
    Assets:Checking              $1,000.00
    Equity:Opening

2024-01-02 Market
    Expenses:Groceries           $80.00
    Assets:Checking

2024-01-03 (1042) Bakery <b>&</b> Cafe
    Expenses:Dining              $5.00
    Assets:Checking

2024-01-04 Store
    Expenses:Household           $20.00
    Assets:Checking
`;

// Line numbers (1-based) of the Assets:Checking postings above
const MARKET = 7;
const BAKERY = 11;
const STORE = 15;

suite("Reconcile View", () => {
  let sandbox: sinon.SinonSandbox;
  let tempDir: string;
  let filePath: string;
  let provider: ReconcileViewProvider;
  let panel: any;
  let watcher: any;
  let showError: sinon.SinonStub;
  let showWarning: sinon.SinonStub;
  let showInfo: sinon.SinonStub;
  let quickPick: sinon.SinonStub;
  let inputBox: sinon.SinonStub;

  const html = () => panel.webview.html as string;
  const send = (message: { command: string; [key: string]: unknown }) =>
    provider.handleMessage(message);
  /** What the file watcher does when the file changes on disk. */
  const fileChanged = () => watcher.onDidChange.lastCall.args[0]();
  const disk = () => fs.readFileSync(filePath, "utf8");
  /** The rows of the table, in display order: posting line then status. */
  const rows = () =>
    [
      ...html().matchAll(
        /<tr class="[^"]*" data-line="(\d+)" data-status="([^"]*)"/g,
      ),
    ].map((m) => `${m[1]}${m[2]}`);

  suiteSetup(async () => {
    const extension = vscode.extensions.getExtension("glasser.ledger-mode");
    if (extension && !extension.isActive) {
      await extension.activate();
    }
  });

  setup(() => {
    sandbox = sinon.createSandbox();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-reconcile-"));
    filePath = path.join(tempDir, "books.ledger");
    fs.writeFileSync(filePath, LEDGER);

    panel = {
      onDidDispose: sandbox.stub(),
      webview: { onDidReceiveMessage: sandbox.stub(), html: "" },
      title: "",
      reveal: sandbox.stub(),
    };
    watcher = {
      onDidChange: sandbox.stub(),
      onDidCreate: sandbox.stub(),
      onDidDelete: sandbox.stub(),
      dispose: sandbox.stub(),
    };
    sandbox.stub(vscode.window, "createWebviewPanel").returns(panel);
    sandbox.stub(vscode.workspace, "createFileSystemWatcher").returns(watcher);
    showError = sandbox.stub(vscode.window, "showErrorMessage");
    showWarning = sandbox.stub(vscode.window, "showWarningMessage");
    showInfo = sandbox.stub(vscode.window, "showInformationMessage");
    quickPick = sandbox.stub(vscode.window, "showQuickPick");
    inputBox = sandbox.stub(vscode.window, "showInputBox");

    provider = new ReconcileViewProvider({ subscriptions: [] } as any);
  });

  teardown(async () => {
    sandbox.restore();
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  suite("the Reconcile command", () => {
    test("opens the view for the active ledger file", async () => {
      const document = await vscode.workspace.openTextDocument(
        vscode.Uri.file(filePath),
      );
      await vscode.window.showTextDocument(document);
      quickPick.resolves("Assets:Checking");

      await vscode.commands.executeCommand("ledger.reconcile");

      assert.strictEqual(rows().length, 3);
      // The extension's own provider owns this panel; close it again
      panel.onDidDispose.lastCall.args[0]();
    });

    test("needs an active ledger file", async () => {
      const document = await vscode.workspace.openTextDocument({
        content: "not a ledger file",
        language: "plaintext",
      });
      await vscode.window.showTextDocument(document);

      await vscode.commands.executeCommand("ledger.reconcile");

      assert.strictEqual(showError.firstCall.args[0], "No active Ledger file");
      assert.strictEqual(quickPick.callCount, 0);
    });
  });

  suite("showing", () => {
    test("lists the account's uncleared postings", async () => {
      await provider.show(filePath, "Assets:Checking");

      assert.deepStrictEqual(rows(), [`${MARKET}`, `${BAKERY}`, `${STORE}`]);
      assert.strictEqual(panel.title, "Reconcile: Assets:Checking");
      assert.ok(html().includes("$-80.00"));
      assert.ok(html().includes('<td class="check">1042</td>'));
      assert.ok(html().includes("Cleared+Pending: <strong>$1,000.00</strong>"));
    });

    test("treats text from the ledger file as text, not markup", async () => {
      await provider.show(filePath, "Assets:Checking");

      assert.ok(html().includes("Bakery &lt;b&gt;&amp;&lt;/b&gt; Cafe"));
      assert.ok(!html().includes("<b>&</b>"));
      assert.ok(!html().includes("onclick"));
    });

    test("escapes every field that comes from the file", () => {
      const nasty = '<img src=x onerror="alert(1)">';
      const state: ReconcileState = {
        account: nasty,
        targetBalance: null,
        transactions: [
          {
            date: nasty,
            description: nasty,
            lineNumber: 1,
            checkCode: nasty,
            accountPostings: [
              { account: nasty, amount: nasty, status: "", lineNumber: 2 },
            ],
          },
        ],
        clearedPendingBalance: nasty,
        lastClearedTransaction: null,
        filePath: "/books.ledger",
        reverseOrder: false,
        selectedLineNumber: null,
      };
      assert.ok(!reconcileHtml(state).includes("<img"));

      // ...and in the "everything is cleared" row
      const cleared = {
        ...state,
        lastClearedTransaction: state.transactions[0],
        transactions: [],
      };
      assert.ok(!reconcileHtml(cleared).includes("<img"));
      // A cleared transaction with no posting to show still renders
      cleared.lastClearedTransaction = {
        ...cleared.lastClearedTransaction,
        accountPostings: [],
      };
      assert.ok(reconcileHtml(cleared).includes('<td class="amount"></td>'));
    });

    test("asks which account when none is given", async () => {
      quickPick.resolves("Assets:Checking");
      await provider.show(filePath);

      assert.deepStrictEqual(quickPick.firstCall.args[0], [
        "Assets:Checking",
        "Equity:Opening",
        "Expenses:Dining",
        "Expenses:Groceries",
        "Expenses:Household",
      ]);
      assert.strictEqual(rows().length, 3);
    });

    test("does nothing when no account is picked", async () => {
      quickPick.resolves(undefined);
      await provider.show(filePath);
      assert.strictEqual(
        (vscode.window.createWebviewPanel as sinon.SinonStub).callCount,
        0,
      );
    });

    test("says so when the file has no accounts", async () => {
      fs.writeFileSync(filePath, "; nothing yet\n");
      await provider.show(filePath);

      assert.strictEqual(
        showError.firstCall.args[0],
        "No accounts found in ledger file",
      );
      assert.strictEqual(quickPick.callCount, 0);
    });

    test("says what is wrong when ledger rejects the file", async () => {
      fs.writeFileSync(filePath, LEDGER + "\n2024-02-30 Never\n");
      await provider.show(filePath);

      const message = showError.firstCall.args[0] as string;
      assert.ok(message.startsWith("Can't list accounts"), message);
      assert.ok(message.includes("books.ledger"), message);
      assert.ok(message.includes("Error: "), message);
      assert.strictEqual(quickPick.callCount, 0);
    });

    test("brings the existing view forward when run again", async () => {
      await provider.show(filePath, "Assets:Checking");
      await provider.show(filePath, "Expenses:Dining");

      assert.strictEqual(
        (vscode.window.createWebviewPanel as sinon.SinonStub).callCount,
        1,
      );
      assert.strictEqual(panel.reveal.callCount, 1);
      assert.strictEqual(panel.title, "Reconcile: Expenses:Dining");
      assert.strictEqual(watcher.dispose.callCount, 1, "old watcher dropped");
    });

    test("shows the last cleared transaction when nothing is left", async () => {
      await provider.show(filePath, "Equity:Opening");

      assert.deepStrictEqual(rows(), []);
      assert.ok(html().includes("All transactions cleared"));
      assert.ok(html().includes('<td class="description">Opening</td>'));
    });

    test("uses the warmed account list", async () => {
      await provider.warmCache(filePath);
      // Even if the file breaks afterwards, the list is still offered
      fs.writeFileSync(filePath, LEDGER + "\n2024-02-30 Never\n");
      await provider.warmCache(filePath);

      quickPick.resolves(undefined);
      await provider.show(filePath);
      assert.strictEqual(quickPick.firstCall.args[0].length, 5);
      assert.strictEqual(showError.callCount, 0);
    });
  });

  suite("when ledger fails", () => {
    test("shows ledger's error instead of an empty list, and recovers", async () => {
      await provider.show(filePath, "Assets:Checking");

      fs.writeFileSync(
        filePath,
        LEDGER + "\n2024-01-05 Unbalanced\n    A  $1\n    B  $2\n",
      );
      await fileChanged();

      assert.ok(html().includes("Reconcile Error"));
      assert.ok(html().includes("Transaction does not balance"));
      assert.ok(html().includes(`data-line="19"`), "links to the line");
      assert.deepStrictEqual(rows(), []);

      // Nothing can be toggled from the error page
      await send({ command: "toggleAll" });
      assert.ok(disk().includes("Unbalanced"));
      assert.ok(!disk().includes("!"));

      fs.writeFileSync(filePath, LEDGER);
      await fileChanged();
      assert.strictEqual(rows().length, 3);
    });

    test("opens the place an error points at", async () => {
      await provider.show(filePath, "Assets:Checking");
      await send({ command: "openFile", filePath, lineNumber: "10" });

      const editor = vscode.window.activeTextEditor!;
      assert.strictEqual(editor.document.uri.fsPath, filePath);
      assert.strictEqual(editor.selection.active.line, 9);
    });

    test("says so when ledger can't be run at all", async () => {
      const configuration = vscode.workspace.getConfiguration("ledger");
      await configuration.update(
        "executablePath",
        path.join(tempDir, "no-such-ledger"),
        vscode.ConfigurationTarget.Global,
      );
      try {
        await provider.show(filePath, "Assets:Checking");
        assert.ok(html().includes("Reconcile Error"));
        assert.ok(html().includes("ENOENT"));
      } finally {
        await configuration.update(
          "executablePath",
          undefined,
          vscode.ConfigurationTarget.Global,
        );
      }
    });

    test("says so when the file is deleted", async () => {
      await provider.show(filePath, "Assets:Checking");
      watcher.onDidDelete.lastCall.args[0]();
      assert.ok(html().includes("Ledger file was deleted"));
    });
  });

  suite("changing statuses", () => {
    test("toggles a posting and moves to the next row", async () => {
      await provider.show(filePath, "Assets:Checking");

      await send({
        command: "toggle",
        lineNumber: MARKET,
        currentStatus: "",
        selectedIndex: 0,
      });
      assert.ok(disk().includes("    ! Assets:Checking"));
      await fileChanged();

      assert.deepStrictEqual(rows(), [`${MARKET}!`, `${BAKERY}`, `${STORE}`]);
      assert.ok(html().includes(`const savedLineNumber = ${BAKERY};`));

      // Toggling it back
      await send({
        command: "toggle",
        lineNumber: MARKET,
        currentStatus: "!",
        selectedIndex: 0,
      });
      assert.strictEqual(disk(), LEDGER);
    });

    test("stays on the last row after toggling it", async () => {
      await provider.show(filePath, "Assets:Checking");
      await send({
        command: "toggle",
        lineNumber: STORE,
        currentStatus: "",
        selectedIndex: 2,
      });
      await fileChanged();
      assert.ok(html().includes(`const savedLineNumber = ${STORE};`));
    });

    test("reports a toggle the file no longer matches", async () => {
      await provider.show(filePath, "Assets:Checking");
      await send({
        command: "toggle",
        lineNumber: MARKET,
        currentStatus: "!", // the file says it is uncleared
        selectedIndex: 0,
      });

      assert.strictEqual(
        showError.firstCall.args[0],
        "Failed to toggle posting status",
      );
      assert.strictEqual(disk(), LEDGER);
    });

    test("Toggle All marks everything pending, then everything uncleared", async () => {
      await provider.show(filePath, "Assets:Checking");

      await send({ command: "toggleAll" });
      await fileChanged();
      assert.deepStrictEqual(rows(), [`${MARKET}!`, `${BAKERY}!`, `${STORE}!`]);

      await send({ command: "toggleAll" });
      assert.strictEqual(disk(), LEDGER);
    });

    test("Toggle All finishes what is partly pending", async () => {
      fs.writeFileSync(
        filePath,
        LEDGER.replace(
          "2024-01-02 Market\n    Expenses:Groceries           $80.00\n    Assets:Checking",
          "2024-01-02 Market\n    Expenses:Groceries           $80.00\n    ! Assets:Checking",
        ),
      );
      await provider.show(filePath, "Assets:Checking");
      await send({ command: "toggleAll" });
      await fileChanged();
      assert.deepStrictEqual(rows(), [`${MARKET}!`, `${BAKERY}!`, `${STORE}!`]);
    });

    test("Toggle All and Clear All report a file that changed underneath", async () => {
      await provider.show(filePath, "Assets:Checking");
      // The view still thinks these are uncleared; on disk they no longer are
      const changed = LEDGER.replace(
        /\n {4}Assets:Checking\n/g,
        "\n    ! Assets:Checking\n",
      );
      fs.writeFileSync(filePath, changed);

      await send({ command: "toggleAll" });
      assert.strictEqual(
        showError.lastCall.args[0],
        "Failed to toggle posting statuses",
      );

      await fileChanged(); // now the view knows they are pending
      fs.writeFileSync(filePath, LEDGER);
      quickPick.resolves("Yes");
      await send({ command: "reconcileAll" });
      assert.strictEqual(
        showError.lastCall.args[0],
        "Failed to clear pending postings",
      );
      assert.strictEqual(disk(), LEDGER);
    });

    test("Clear All clears pending postings after asking", async () => {
      await provider.show(filePath, "Assets:Checking");

      await send({ command: "reconcileAll" });
      assert.strictEqual(
        showInfo.firstCall.args[0],
        "No pending postings to clear",
      );

      await send({
        command: "toggle",
        lineNumber: MARKET,
        currentStatus: "",
        selectedIndex: 0,
      });
      await send({
        command: "toggle",
        lineNumber: BAKERY,
        currentStatus: "",
        selectedIndex: 1,
      });
      await fileChanged();
      const pending = disk();

      quickPick.resolves("No");
      await send({ command: "reconcileAll" });
      assert.strictEqual(
        quickPick.lastCall.args[1].placeHolder,
        "Clear 2 pending posting(s)?",
      );
      assert.strictEqual(disk(), pending);

      quickPick.resolves("Yes");
      await send({ command: "reconcileAll" });
      await fileChanged();
      assert.deepStrictEqual(rows(), [`${STORE}`]);
      assert.strictEqual(disk().match(/\* Assets:Checking/g)?.length, 2);
      assert.ok(html().includes("Cleared+Pending: <strong>$915.00</strong>"));
    });
  });

  suite("with unsaved changes in the editor", () => {
    let document: vscode.TextDocument;

    setup(async () => {
      await provider.show(filePath, "Assets:Checking");
      await send({
        command: "toggle",
        lineNumber: MARKET,
        currentStatus: "",
        selectedIndex: 0,
      });
      await fileChanged();

      document = await vscode.workspace.openTextDocument(
        vscode.Uri.file(filePath),
      );
      const editor = await vscode.window.showTextDocument(document);
      await editor.edit((edit) =>
        edit.insert(new vscode.Position(0, 0), "; a note\n"),
      );
      assert.ok(document.isDirty);
    });

    teardown(async () => {
      await vscode.commands.executeCommand(
        "workbench.action.revertAndCloseActiveEditor",
      );
    });

    const toggleBakery = () =>
      send({
        command: "toggle",
        lineNumber: BAKERY,
        currentStatus: "",
        selectedIndex: 1,
      });
    const attempts: [string, () => Promise<void>][] = [
      ["toggle", toggleBakery],
      ["Toggle All", () => send({ command: "toggleAll" })],
      ["Clear All", () => send({ command: "reconcileAll" })],
    ];

    for (const [name, attempt] of attempts) {
      test(`${name} is refused, and nothing is written`, async () => {
        const before = disk();
        showWarning.resolves(undefined);

        await attempt();

        assert.strictEqual(showWarning.callCount, 1);
        const [message, button] = showWarning.firstCall.args;
        assert.ok(message.includes("books.ledger has unsaved changes"));
        assert.strictEqual(button, "Save");
        assert.strictEqual(disk(), before);
        assert.ok(document.isDirty);
        assert.strictEqual(quickPick.callCount, 0, "no confirmation asked");
      });
    }

    test("Save saves the file, and still leaves the status alone", async () => {
      showWarning.resolves("Save");

      await toggleBakery();

      assert.ok(!document.isDirty);
      assert.ok(disk().startsWith("; a note\n"));
      assert.strictEqual(disk().match(/! Assets:Checking/g)?.length, 1);

      // Once saved, the same action goes through
      await fileChanged();
      await send({
        command: "toggle",
        lineNumber: BAKERY + 1,
        currentStatus: "",
        selectedIndex: 1,
      });
      assert.strictEqual(showWarning.callCount, 1);
      assert.strictEqual(disk().match(/! Assets:Checking/g)?.length, 2);
    });
  });

  suite("other commands", () => {
    setup(() => provider.show(filePath, "Assets:Checking"));

    test("Enter opens the posting in the editor", async () => {
      await send({ command: "openInEditor", lineNumber: BAKERY });
      const editor = vscode.window.activeTextEditor!;
      assert.strictEqual(editor.document.uri.fsPath, filePath);
      assert.strictEqual(editor.selection.active.line, BAKERY - 1);
    });

    test("moving the selection scrolls the editor to the posting", async () => {
      await send({ command: "openInEditor", lineNumber: MARKET });
      await send({ command: "scrollToLine", lineNumber: STORE });
      assert.strictEqual(
        vscode.window.activeTextEditor!.selection.active.line,
        STORE - 1,
      );
    });

    test("a target balance shows how far off the cleared balance is", async () => {
      inputBox.resolves("$920.00");
      await send({ command: "setTarget" });
      assert.strictEqual(inputBox.firstCall.args[0].value, "");
      assert.ok(html().includes("<strong"));
      assert.ok(html().includes("$920.00"));
      assert.ok(
        html().includes('<span class="delta-nonzero">Delta: -$80.00</span>'),
      );

      // The current target is offered for editing
      inputBox.resolves("1000");
      await send({ command: "setTarget" });
      assert.strictEqual(inputBox.secondCall.args[0].value, "$920.00");
      assert.ok(
        html().includes('<span class="delta-zero">Delta: $0.00</span>'),
      );
    });

    test("a target of zero is still a target", async () => {
      inputBox.resolves("0");
      await send({ command: "setTarget" });
      inputBox.resolves(undefined);
      await send({ command: "setTarget" });
      assert.strictEqual(inputBox.secondCall.args[0].value, "$0.00");
    });

    test("a target that isn't a number is refused", async () => {
      inputBox.resolves("lots");
      await send({ command: "setTarget" });
      assert.strictEqual(showError.firstCall.args[0], "Invalid balance format");
      assert.ok(!html().includes("Delta:"));

      // Cancelling changes nothing
      inputBox.resolves(undefined);
      await send({ command: "setTarget" });
      assert.strictEqual(showError.callCount, 1);
    });

    test("switches account, forgetting the target", async () => {
      inputBox.resolves("$920.00");
      await send({ command: "setTarget" });

      quickPick.resolves("Expenses:Dining");
      await send({ command: "switchAccount" });
      assert.strictEqual(panel.title, "Reconcile: Expenses:Dining");
      assert.ok(!html().includes("Delta:"));

      quickPick.resolves(undefined);
      await send({ command: "switchAccount" });
      assert.strictEqual(panel.title, "Reconcile: Expenses:Dining");
    });

    test("reverses the order, keeping the selection", async () => {
      await send({ command: "selectionChanged", lineNumber: BAKERY });
      await send({ command: "toggleSort" });

      assert.deepStrictEqual(rows(), [`${STORE}`, `${BAKERY}`, `${MARKET}`]);
      assert.ok(html().includes(`const savedLineNumber = ${BAKERY};`));

      // After toggling in reversed order, "next" is the row shown below
      await send({
        command: "toggle",
        lineNumber: BAKERY,
        currentStatus: "",
        selectedIndex: 1,
      });
      await fileChanged();
      assert.ok(html().includes(`const savedLineNumber = ${MARKET};`));
    });

    test("refreshes on request and when the file is recreated", async () => {
      fs.writeFileSync(
        filePath,
        LEDGER.replace("2024-01-04 Store", "2024-01-04 * Store"),
      );
      await send({ command: "refresh" });
      assert.strictEqual(rows().length, 2);

      fs.writeFileSync(filePath, LEDGER);
      await watcher.onDidCreate.lastCall.args[0]();
      assert.strictEqual(rows().length, 3);
    });

    test("ignores messages it doesn't know", async () => {
      const before = html();
      await send({ command: "somethingElse" });
      assert.strictEqual(html(), before);
    });
  });

  suite("without a view", () => {
    test("messages are ignored before the view is opened", async () => {
      await send({ command: "toggleAll" });
      assert.strictEqual(disk(), LEDGER);
    });

    test("closing the view stops everything", async () => {
      await provider.show(filePath, "Assets:Checking");
      const shown = html();
      panel.onDidDispose.lastCall.args[0]();
      assert.strictEqual(watcher.dispose.callCount, 1);

      await send({ command: "toggleAll" });
      assert.strictEqual(disk(), LEDGER);

      // Late file events find nothing to update
      await fileChanged();
      watcher.onDidDelete.lastCall.args[0]();
      assert.strictEqual(html(), shown);
    });
  });
});
