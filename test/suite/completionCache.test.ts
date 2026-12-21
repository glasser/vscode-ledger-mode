// Tests for the completion cache and for how suggestions are ranked

import * as assert from "assert";
import * as vscode from "vscode";
import { CompletionCache, usageWeight } from "../../src/completionCache";
import { rankCompletions } from "../../src/completionProvider";

suite("Completion Cache", () => {
  const NOW = new Date(2026, 0, 1);

  teardown(async () => {
    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  });

  async function open(content: string): Promise<vscode.TextDocument> {
    return vscode.workspace.openTextDocument({ content, language: "ledger" });
  }

  test("parses once for as long as the text is unchanged", async () => {
    const cache = new CompletionCache();
    const document = await open(
      "2025-01-01 Market\n Expenses:Groceries  $5\n Assets:Checking\n",
    );

    const payees = cache.getPayees(document, NOW);
    assert.deepStrictEqual([...payees.keys()], ["Market"]);
    assert.strictEqual(cache.getPayees(document, NOW), payees);
    assert.strictEqual(
      cache.getTransactions(document),
      cache.getTransactions(document),
    );
    assert.deepStrictEqual(
      [...cache.getAccounts(document, NOW).keys()],
      ["Expenses:Groceries", "Assets:Checking"],
    );
  });

  test("sees an edit straight away", async () => {
    const cache = new CompletionCache();
    const document = await open("2025-01-01 Market\n Assets:Checking\n");
    const editor = await vscode.window.showTextDocument(document);
    assert.deepStrictEqual(
      [...cache.getPayees(document, NOW).keys()],
      ["Market"],
    );

    await editor.edit((edit) =>
      edit.insert(new vscode.Position(2, 0), "2025-01-02 Bakery\n"),
    );

    assert.deepStrictEqual(
      [...cache.getPayees(document, NOW).keys()],
      ["Market", "Bakery"],
    );
    assert.strictEqual(cache.getTransactions(document).length, 2);

    await vscode.commands.executeCommand(
      "workbench.action.revertAndCloseActiveEditor",
    );
  });

  test("keeps documents apart", async () => {
    const cache = new CompletionCache();
    const one = await open("2025-01-01 Market\n Assets:Checking\n");
    const two = await open("2025-01-01 Bakery\n Assets:Savings\n");

    assert.deepStrictEqual([...cache.getPayees(one).keys()], ["Market"]);
    assert.deepStrictEqual([...cache.getPayees(two).keys()], ["Bakery"]);
    assert.deepStrictEqual(
      [...cache.getAccounts(two).keys()],
      ["Assets:Savings"],
    );
  });

  test("leaves out a header with no payee", async () => {
    const cache = new CompletionCache();
    const document = await open(
      "2025-01-01\n Assets:Checking  $1\n Assets:Savings\n",
    );
    assert.strictEqual(cache.getPayees(document, NOW).size, 0);
    assert.strictEqual(cache.getAccounts(document, NOW).size, 2);
  });

  suite("how much a use counts", () => {
    const yearsAgo = (years: number) => new Date(2026 - years, 0, 1);
    const close = (actual: number, expected: number) =>
      assert.ok(
        Math.abs(actual - expected) < 0.005,
        `${actual} is not about ${expected}`,
      );

    test("halves every two years", () => {
      close(usageWeight(NOW, NOW), 1);
      close(usageWeight(yearsAgo(2), NOW), 0.5);
      close(usageWeight(yearsAgo(4), NOW), 0.25);
      close(usageWeight(yearsAgo(10), NOW), 1 / 32);
    });

    test("barely fades something that comes round once a year", () => {
      // Last year's annual bill still outranks any number of... one
      // 13-month-old use is worth about 0.69 of a use today.
      close(usageWeight(new Date(2024, 11, 1), NOW), 0.69);
    });

    test("treats a future date as today, and no date as nothing", () => {
      assert.strictEqual(usageWeight(new Date(2030, 0, 1), NOW), 1);
      assert.strictEqual(usageWeight(null, NOW), 0);
    });

    test("adds up over a document", async () => {
      const cache = new CompletionCache();
      const document = await open(
        [
          "2026-01-01 Market",
          " Expenses:Groceries  $5",
          " Assets:Checking",
          "",
          "2024/01/01 Market",
          " Expenses:Groceries  $5",
          " Assets:Savings",
          "",
        ].join("\n"),
      );
      close(cache.getPayees(document, NOW).get("Market")!, 1.5);
      const accounts = cache.getAccounts(document, NOW);
      close(accounts.get("Expenses:Groceries")!, 1.5);
      close(accounts.get("Assets:Checking")!, 1);
      close(accounts.get("Assets:Savings")!, 0.5);
    });
  });

  suite("ranking", () => {
    const scores = new Map([
      ["Corner Bakery", 0.1],
      ["Corner Shop", 2],
      ["Zoo Corner", 5],
      ["Corner Cafe", 0.1],
      ["Market", 9],
    ]);

    test("most used first, then alphabetical", () => {
      assert.deepStrictEqual(rankCompletions(scores, "corner"), [
        "Zoo Corner",
        "Corner Shop",
        "Corner Bakery",
        "Corner Cafe",
      ]);
    });

    test("names starting with what was typed can go first", () => {
      assert.deepStrictEqual(
        rankCompletions(scores, "Corner", { prefixFirst: true }),
        ["Corner Shop", "Corner Bakery", "Corner Cafe", "Zoo Corner"],
      );
    });

    test("leaves out what is already typed in full", () => {
      assert.deepStrictEqual(rankCompletions(scores, "Market"), []);
      // ...but only an exact match: other capitalisation is still offered
      assert.deepStrictEqual(rankCompletions(scores, "market"), ["Market"]);
    });

    test("offers everything when nothing is typed", () => {
      assert.strictEqual(rankCompletions(scores, "").length, 5);
      assert.strictEqual(rankCompletions(scores, "")[0], "Market");
    });
  });
});
