// Interface to the ledger CLI for reconciliation data extraction
// Gets accounts, uncleared transactions, and balance information

import { runLedgerOrThrow } from "./ledgerCli";
import { SExpParser, SExpValue } from "./sexpParser";

export interface LedgerPosting {
  account: string;
  amount: string;
  status: "" | "!" | "*";
  lineNumber: number;
}

export interface ReconciliationEntry {
  date: string;
  description: string;
  lineNumber: number;
  checkCode: string;
  accountPostings: LedgerPosting[];
}

// Every method here throws if ledger fails (a LedgerCommandError, for
// example because the file has an error) or prints something unreadable (an
// UnexpectedLedgerOutputError). Callers must show that to the user: an
// empty result would look like a real answer.
export class ReconcileLedgerInterface {
  constructor(private ledgerFile: string) {}

  private runLedgerCommand(args: string[]): Promise<string> {
    return runLedgerOrThrow([
      "-f",
      this.ledgerFile,
      "--no-aliases",
      "--no-pager",
      "--price-db",
      "/dev/null",
      ...args,
    ]);
  }

  async getAccounts(): Promise<string[]> {
    const output = await this.runLedgerCommand(["accounts"]);
    return output
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .sort();
  }

  async getUnclearedTransactionsForAccount(
    account: string,
  ): Promise<ReconciliationEntry[]> {
    const output = await this.runLedgerCommand([
      "--uncleared",
      "emacs",
      account,
    ]);
    return parseEmacsOutput(output);
  }

  async getLastClearedTransaction(
    account: string,
  ): Promise<ReconciliationEntry | null> {
    const output = await this.runLedgerCommand(["--cleared", "emacs", account]);
    const transactions = parseEmacsOutput(output);
    return transactions.length > 0
      ? transactions[transactions.length - 1]
      : null;
  }

  async getClearedAndPendingBalance(account: string): Promise<string> {
    const output = await this.runLedgerCommand([
      "--limit",
      "cleared or pending",
      "balance",
      account,
    ]);
    // The first column of the first line is the total; no output at all
    // means nothing is cleared or pending yet.
    const total = output.trim().split("\n")[0].trim().split(/\s+/)[0];
    return total || "$0.00";
  }
}

/**
 * Ledger's `emacs` report printed something this code does not understand.
 * That has never been seen from a real ledger, but if it happens the user
 * must be told: a list with entries quietly missing, or with made-up values
 * filled in, would look like a real answer.
 */
export class UnexpectedLedgerOutputError extends Error {
  constructor(problem: string, found: SExpValue) {
    const shown = JSON.stringify(found);
    super(
      `Could not read ledger's output: ${problem}, but found ` +
        (shown.length > 60 ? shown.slice(0, 60) + "..." : shown),
    );
    this.name = "UnexpectedLedgerOutputError";
  }
}

/**
 * Reads the output of `ledger emacs`: a list of transactions, each
 * `("file" line (date-high date-low ...) code "payee" posting...)`, where a
 * posting is `(line "account" "amount" status ...)`.
 */
export function parseEmacsOutput(output: string): ReconciliationEntry[] {
  // Nothing matched: ledger prints nothing at all.
  if (!output.trim()) {
    return [];
  }

  let parsed: SExpValue;
  try {
    parsed = new SExpParser().parse(output.split(/\s+/).join(" "));
  } catch (error) {
    throw new UnexpectedLedgerOutputError(
      `expected a list of transactions (${(error as Error).message})`,
      output.trim(),
    );
  }
  if (!Array.isArray(parsed)) {
    throw new UnexpectedLedgerOutputError(
      "expected a list of transactions",
      parsed,
    );
  }
  return parsed.map(readTransaction);
}

function readTransaction(data: SExpValue): ReconciliationEntry {
  if (!Array.isArray(data) || data.length < 5) {
    throw new UnexpectedLedgerOutputError(
      "expected a transaction (file, line, date, code, payee)",
      data,
    );
  }
  const [, lineNumber, date, checkCode, description, ...postings] = data;
  if (typeof lineNumber !== "number") {
    throw new UnexpectedLedgerOutputError(
      "expected a transaction's line number",
      lineNumber,
    );
  }
  if (
    !Array.isArray(date) ||
    typeof date[0] !== "number" ||
    typeof date[1] !== "number"
  ) {
    throw new UnexpectedLedgerOutputError(
      "expected a transaction's date",
      date,
    );
  }
  // No code is nil; a code is a string.
  if (checkCode !== null && typeof checkCode !== "string") {
    throw new UnexpectedLedgerOutputError(
      "expected a transaction's code",
      checkCode,
    );
  }
  // Ledger always supplies a payee ("<Unspecified payee>" if none is written).
  if (typeof description !== "string") {
    throw new UnexpectedLedgerOutputError(
      "expected a transaction's payee",
      description,
    );
  }
  return {
    date: formatEmacsDate(date[0], date[1]),
    description,
    lineNumber,
    checkCode: checkCode ?? "",
    accountPostings: postings.map(readPosting),
  };
}

function readPosting(data: SExpValue): LedgerPosting {
  if (!Array.isArray(data) || data.length < 3) {
    throw new UnexpectedLedgerOutputError(
      "expected a posting (line, account, amount)",
      data,
    );
  }
  const [lineNumber, account, amount, status] = data;
  if (typeof lineNumber !== "number") {
    throw new UnexpectedLedgerOutputError(
      "expected a posting's line number",
      lineNumber,
    );
  }
  if (typeof account !== "string") {
    throw new UnexpectedLedgerOutputError(
      "expected a posting's account",
      account,
    );
  }
  if (typeof amount !== "string") {
    throw new UnexpectedLedgerOutputError(
      "expected a posting's amount",
      amount,
    );
  }
  return { account, amount, status: readStatus(status), lineNumber };
}

// Ledger prints nil for uncleared, the word pending, and the atom t (read
// here as the string "t") for cleared.
function readStatus(status: SExpValue | undefined): "" | "!" | "*" {
  // nil, or left off the end of the posting altogether
  if (status === null || status === undefined) {
    return "";
  }
  if (status === "pending") {
    return "!";
  }
  if (status === "t") {
    return "*";
  }
  throw new UnexpectedLedgerOutputError("expected a posting's status", status);
}

// Emacs-style time: seconds since 1970 split into high and low 16 bits.
function formatEmacsDate(high: number, low: number): string {
  const dt = new Date((high * 65536 + low) * 1000);
  return `${dt.getFullYear()}/${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")}`;
}
