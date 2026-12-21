// Tests for the visual "now" marker
// (where it goes in a file is tested from files in test/data/nowMarker)

import * as assert from "assert";
import * as sinon from "sinon";
import * as vscode from "vscode";
import { NowMarkerProvider } from "../../src/nowMarker";
import { msUntilNextDay } from "../../src/ledgerDates";

const LEDGER = `2015-12-22 Past
    Assets:Cash    $100.00
    Income:Salary

2015-12-24 Future
    Assets:Cash    $50.00
    Income:Bonus`;

suite("Now Marker Tests", () => {
  let sandbox: sinon.SinonSandbox;
  let clock: sinon.SinonFakeTimers | undefined;
  let today: Date;
  let provider: NowMarkerProvider;

  // VSCode's editor objects are frozen, so to see where the marker is put
  // the provider is shown a stand-in active editor: the real document, and
  // a setDecorations that records its calls.
  let activeEditor: sinon.SinonStub;

  // The extension's own marker is running too, and sees the same stand-in.
  // Only the placements made by the provider under test count.
  function placements(setDecorations: sinon.SinonSpy): number[][] {
    return setDecorations
      .getCalls()
      .filter((call) => call.args[0] === (provider as any).decorationType)
      .map((call) =>
        call.args[1].map((d: vscode.DecorationOptions) => d.range.start.line),
      );
  }

  /** Lines the marker was last placed on. */
  function markedLines(setDecorations: sinon.SinonSpy): number[] | undefined {
    return placements(setDecorations).pop();
  }

  async function openLedger(content: string, language = "ledger") {
    const document = await vscode.workspace.openTextDocument({
      content,
      language,
    });
    const editor = await vscode.window.showTextDocument(document);
    const setDecorations = sandbox.spy();
    activeEditor.value({ document, setDecorations });
    return { editor, document, setDecorations };
  }

  setup(() => {
    sandbox = sinon.createSandbox();
    activeEditor = sandbox.stub(vscode.window, "activeTextEditor");
    activeEditor.value(undefined);
    today = new Date(2015, 11, 23, 10, 0, 0);
  });

  teardown(async () => {
    provider?.dispose();
    clock?.restore();
    clock = undefined;
    sandbox.restore();
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  });

  test("marks where today goes in the active ledger file", async () => {
    const { setDecorations } = await openLedger(LEDGER);
    provider = new NowMarkerProvider(() => today);

    assert.deepStrictEqual(markedLines(setDecorations), [3]);
  });

  test("marks the last line when everything is in the past", async () => {
    const { editor, setDecorations } = await openLedger(
      "2015-12-01 Past\n    Assets:Cash  $1",
    );
    provider = new NowMarkerProvider(() => today);
    assert.deepStrictEqual(markedLines(setDecorations), [1]);

    provider.jumpToNow(editor);
    assert.strictEqual(editor.selection.active.line, 1);
  });

  test("marks the only line of an empty file", async () => {
    const { setDecorations } = await openLedger("");
    provider = new NowMarkerProvider(() => today);
    assert.deepStrictEqual(markedLines(setDecorations), [0]);
  });

  test("leaves other kinds of file alone, and copes with no editor", async () => {
    provider = new NowMarkerProvider(() => today);
    const { setDecorations } = await openLedger(LEDGER, "plaintext");
    provider.updateDecorations();
    assert.strictEqual(placements(setDecorations).length, 0);
  });

  test("follows the active editor", async () => {
    provider = new NowMarkerProvider(() => today);
    const { setDecorations } = await openLedger(LEDGER);

    // What VSCode does when the editor becomes active
    provider.updateDecorations();
    assert.deepStrictEqual(markedLines(setDecorations), [3]);
  });

  test("jumps to the marker and says so", async () => {
    const { editor } = await openLedger(LEDGER);
    provider = new NowMarkerProvider(() => today);
    const info = sandbox.stub(vscode.window, "showInformationMessage");

    provider.jumpToNow(editor);

    assert.strictEqual(editor.selection.active.line, 3);
    assert.strictEqual(
      info.firstCall.args[0],
      "Jumped to current date position",
    );
  });

  test("moves the marker once typing pauses", async function () {
    this.timeout(10000);
    const { editor, setDecorations } = await openLedger(LEDGER);
    provider = new NowMarkerProvider(() => today);
    // Let VSCode finish announcing the new editor before counting
    await new Promise((resolve) => setTimeout(resolve, 300));
    const before = placements(setDecorations).length;

    // A burst of edits: a new transaction dated before today, at the top,
    // typed a line at a time
    const typed = [
      "2015-12-01 Earlier\n",
      "    Assets:Cash  $1\n",
      "    Income:Salary\n",
      "    ; a note\n",
      "    ; another\n",
      "\n",
    ];
    for (const [line, text] of typed.entries()) {
      await editor.edit((edit) =>
        edit.insert(new vscode.Position(line, 0), text),
      );
    }

    const deadline = Date.now() + 5000;
    while (
      markedLines(setDecorations)?.[0] !== 3 + typed.length &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.deepStrictEqual(markedLines(setDecorations), [3 + typed.length]);
    const placed = placements(setDecorations).length - before;
    assert.ok(
      placed < typed.length,
      `placed ${placed} times for ${typed.length} edits`,
    );
  });

  test("ignores edits to documents that aren't in the active editor", async () => {
    const other = await openLedger(LEDGER);
    const { setDecorations } = await openLedger("2015-12-01 Past");
    provider = new NowMarkerProvider(() => today);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const before = placements(setDecorations).length;

    const edit = new vscode.WorkspaceEdit();
    edit.insert(other.document.uri, new vscode.Position(0, 0), "; note\n");
    await vscode.workspace.applyEdit(edit);
    await new Promise((resolve) => setTimeout(resolve, 400));

    assert.strictEqual(placements(setDecorations).length, before);
    assert.strictEqual(placements(other.setDecorations).length, 0);
  });

  test("moves the marker when the day changes", async () => {
    const { setDecorations } = await openLedger(LEDGER);
    // Only the timers are faked, so "today" stays in our hands
    clock = sinon.useFakeTimers({
      now: new Date(2015, 11, 23, 23, 59, 0),
      toFake: ["setTimeout", "clearTimeout"],
    });
    today = new Date(2015, 11, 23, 23, 59, 0);
    provider = new NowMarkerProvider(() => today);
    assert.deepStrictEqual(markedLines(setDecorations), [3]);

    // Christmas Eve arrives: today is now the day of the second transaction
    today = new Date(2015, 11, 24, 0, 0, 1);
    clock.tick(61 * 1000);
    assert.deepStrictEqual(markedLines(setDecorations), [6]);

    // ...and it is ready for the midnight after that
    today = new Date(2015, 11, 25, 0, 0, 1);
    clock.tick(24 * 60 * 60 * 1000);
    assert.strictEqual(placements(setDecorations).length, 3);
  });

  test("knows how long is left of the day", () => {
    assert.strictEqual(
      msUntilNextDay(new Date(2015, 11, 23, 23, 59, 0)),
      60 * 1000,
    );
    assert.strictEqual(
      msUntilNextDay(new Date(2015, 11, 31, 0, 0, 0)),
      24 * 60 * 60 * 1000,
    );
  });
});
