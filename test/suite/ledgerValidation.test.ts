// Tests for running ledger: checking text that isn't saved, and what
// happens when the ledger process itself misbehaves

import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  LedgerCli,
  LedgerCommandError,
  failureText,
  priceDbPathFor,
  runLedger,
  runLedgerOrThrow,
} from "../../src/ledgerCli";

suite("Ledger Validation Tests", () => {
  let tempDir: string;

  /** Writes an executable that stands in for ledger. */
  function fakeLedger(name: string, script: string): string {
    const file = path.join(tempDir, name);
    fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return file;
  }

  suiteSetup(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-validation-"));
  });

  suiteTeardown(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("checks the text it is given, not the file on disk", async () => {
    const filePath = path.join(tempDir, "saved.ledger");
    fs.writeFileSync(
      filePath,
      "2024-01-01 Market\n Expenses:Groceries  $5\n Assets:Checking\n",
    );
    const cli = new LedgerCli();

    assert.deepStrictEqual(await cli.validateFile(filePath), []);

    const unsaved =
      "2024-01-01 Market\n Expenses:Groceries  $5\n Assets:Checking  $-4\n";
    const errors = await cli.validateText(unsaved, filePath);
    assert.strictEqual(errors.length, 1);
    assert.strictEqual(
      errors[0].message,
      "Transaction does not balance (off by $1)",
    );
    assert.strictEqual(errors[0].line, 2);
  });

  test("resolves relative includes next to the file, and reports their errors on the include line", async () => {
    fs.writeFileSync(
      path.join(tempDir, "archive.ledger"),
      "2020-01-01 Bakery\n Expenses:Dining  $5\n Assets:Checking  $-4\n",
    );
    // The main file need not exist on disk: only its folder matters.
    const errors = await new LedgerCli().validateText(
      "; my books\n\ninclude archive.ledger\n",
      path.join(tempDir, "never-saved.ledger"),
    );

    assert.strictEqual(errors.length, 1);
    assert.strictEqual(
      errors[0].message,
      "archive.ledger line 3: Transaction does not balance (off by $1)",
    );
    assert.strictEqual(errors[0].line, 2, "the include line");
    assert.strictEqual(errors[0].related?.line, 2);
    assert.strictEqual(
      path.basename(errors[0].related!.file),
      "archive.ledger",
    );
  });

  test("checks text with no file behind it", async () => {
    const cli = new LedgerCli();
    assert.deepStrictEqual(
      await cli.validateText(
        "2024-01-01 Market\n Expenses:Groceries  $5\n Assets:Checking\n",
        "Untitled-1",
      ),
      [],
    );
    const errors = await cli.validateText("2024-02-30 Market\n", "Untitled-1");
    assert.strictEqual(errors.length, 1);
    assert.strictEqual(errors[0].line, 0);
  });

  test("a killed ledger is a failure, not a clean file", async () => {
    const cli = new LedgerCli(fakeLedger("killed", "kill -9 $$"));
    assert.deepStrictEqual(await cli.validateText("anything", "Untitled-1"), [
      { message: "Ledger was killed by SIGKILL", severity: "error" },
    ]);
  });

  test("a failure with output nobody recognises is still reported", async () => {
    const cli = new LedgerCli(fakeLedger("odd", "echo boom >&2; exit 3"));
    assert.deepStrictEqual(await cli.validateText("anything", "Untitled-1"), [
      { message: "Ledger failed (code 3): boom\n", severity: "error" },
    ]);

    const silent = new LedgerCli(fakeLedger("silent", "exit 3"));
    assert.deepStrictEqual(
      await silent.validateText("anything", "Untitled-1"),
      [{ message: "Ledger failed (code 3)", severity: "error" }],
    );
  });

  test("a ledger that exits without reading its input is not a crash", async () => {
    const executable = fakeLedger("deaf", "exit 0");
    const result = await runLedger([], {
      executable,
      stdin: "x".repeat(8 * 1024 * 1024),
    });
    assert.strictEqual(result.success, true);
  });

  test("runLedgerOrThrow carries ledger's output in the error", async () => {
    const executable = fakeLedger("failing", "echo nope >&2; exit 2");
    await assert.rejects(
      runLedgerOrThrow([], { executable }),
      (error: Error) =>
        error instanceof LedgerCommandError &&
        error.result.exitCode === 2 &&
        error.result.stderr === "nope\n" &&
        error.message === "Ledger failed (code 2): nope\n",
    );
    assert.strictEqual(
      await runLedgerOrThrow([], { executable: fakeLedger("ok", "echo hi") }),
      "hi\n",
    );
  });

  test("describes a failure in ledger's words when it has any", () => {
    const result = { success: false, stdout: "", stderr: "", exitCode: 1 };
    assert.strictEqual(
      failureText(
        new LedgerCommandError("wrapper", { ...result, stderr: "Error: x" }),
      ),
      "Error: x",
    );
    assert.strictEqual(
      failureText(new LedgerCommandError("wrapper", result)),
      "wrapper",
    );
    assert.strictEqual(failureText(new Error("plain")), "plain");
    assert.strictEqual(failureText("just text"), "just text");
  });

  test("a missing ledger binary is reported as unavailable", async () => {
    const cli = new LedgerCli(path.join(tempDir, "no-such-ledger"));
    assert.strictEqual(await cli.isLedgerAvailable(), false);
    await assert.rejects(cli.validateText("anything", "Untitled-1"));
  });

  test("the balance report uses the price database when there is one", async () => {
    const filePath = path.join(tempDir, "priced.ledger");
    fs.writeFileSync(
      filePath,
      "; price-db: my-prices\n2024-01-01 Broker\n Assets:Shares  2 ACME\n Assets:Checking  $-20\n",
    );
    const cli = new LedgerCli();

    // With no price database, the shares are worth what was paid for them
    const without = await cli.getBalanceReport(filePath);
    assert.ok(!without.command.includes("--price-db"));
    assert.ok(without.report.includes("$20"), without.report);

    const prices = path.join(tempDir, "my-prices");
    fs.writeFileSync(prices, "P 2024-01-02 ACME $15\n");
    const priced = await cli.getBalanceReport(filePath);
    assert.ok(priced.command.includes(`--price-db ${prices}`), priced.command);
    assert.ok(priced.report.includes("$30"), priced.report);
  });

  test("finds the price database a file asks for", () => {
    const withDirective = path.join(tempDir, "with-directive.ledger");
    fs.writeFileSync(withDirective, "; price-db: data/my-prices\n");
    assert.strictEqual(
      priceDbPathFor(withDirective),
      path.join(tempDir, "data", "my-prices"),
    );

    const absolute = path.join(tempDir, "absolute.ledger");
    fs.writeFileSync(absolute, "; a comment\n; price-db: /somewhere/prices\n");
    assert.strictEqual(priceDbPathFor(absolute), "/somewhere/prices");

    const plain = path.join(tempDir, "plain.ledger");
    fs.writeFileSync(plain, "2024-01-01 Market\n");
    assert.strictEqual(priceDbPathFor(plain), path.join(tempDir, "prices"));

    // A file that can't be read gets the default too
    assert.strictEqual(
      priceDbPathFor(path.join(tempDir, "missing.ledger")),
      path.join(tempDir, "prices"),
    );
  });
});
