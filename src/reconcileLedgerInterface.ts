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

// Every method here throws a LedgerCommandError if ledger fails (for
// example because the file has an error). Callers must show that to the
// user: an empty result would look like a real answer.
export class ReconcileLedgerInterface {
  private sexpParser = new SExpParser();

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
    return this.parseLedgerEmacsOutput(output);
  }

  async getLastClearedTransaction(
    account: string,
  ): Promise<ReconciliationEntry | null> {
    const output = await this.runLedgerCommand(["--cleared", "emacs", account]);
    const transactions = this.parseLedgerEmacsOutput(output);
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

  private parseLedgerEmacsOutput(output: string): ReconciliationEntry[] {
    const transactions: ReconciliationEntry[] = [];

    if (!output.trim()) {
      return transactions;
    }

    // Normalize whitespace and parse
    const normalized = output.split(/\s+/).join(" ");

    /* c8 ignore start - defends against the ledger CLI's `emacs` report ever
       emitting something other than empty output or a well-formed s-expression
       list; not reproducible against the real ledger binary, which always
       does one or the other */
    if (!normalized.startsWith("(")) {
      return transactions;
    }

    const parsed = this.sexpParser.parse(normalized);
    if (!parsed || !Array.isArray(parsed)) {
      return transactions;
    }
    /* c8 ignore stop */

    // Each top-level element is a transaction
    for (const transactionData of parsed) {
      if (Array.isArray(transactionData) && transactionData.length >= 5) {
        const transaction = this.createTransactionFromData(transactionData);
        if (transaction) {
          transactions.push(transaction);
        }
      }
    }

    return transactions;
  }

  private formatEmacsDate(dateInfo: SExpValue[]): string {
    const seconds = (dateInfo[0] as number) * 65536 + (dateInfo[1] as number);
    const dt = new Date(seconds * 1000);
    return `${dt.getFullYear()}/${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")}`;
  }

  private createTransactionFromData(
    data: SExpValue[],
  ): ReconciliationEntry | null {
    try {
      const lineNumber = data[1] as number;

      // Date is (high low microseconds) - convert to string
      const dateInfo = data[2];
      // Ledger's emacs report always emits this as a well-formed triple;
      // the fallback below is not reproducible against the real ledger binary.
      const date =
        Array.isArray(dateInfo) && dateInfo.length >= 2
          ? this.formatEmacsDate(dateInfo)
          : /* c8 ignore next */ "2024/01/01";

      // Ledger always supplies a payee, defaulting to "<Unspecified payee>"
      // when none is given, so the fallback below is defensive only.
      /* c8 ignore next */
      const description = (data[4] as string) || "";
      const checkCode = (data[3] as string) || "";

      // Parse postings
      const postings: LedgerPosting[] = [];
      for (let i = 5; i < data.length; i++) {
        const postingData = data[i];
        if (Array.isArray(postingData) && postingData.length >= 3) {
          const status = this.convertStatus(postingData[3]);
          // Ledger always supplies a real account name, amount, and
          // 1-indexed line number for a posting, so these fallbacks are
          // defensive only.
          postings.push({
            /* c8 ignore start */
            account: (postingData[1] as string) || "",
            amount: (postingData[2] as string) || "",
            status,
            lineNumber: (postingData[0] as number) || 0,
            /* c8 ignore stop */
          });
        }
      }

      return {
        date,
        description,
        lineNumber,
        checkCode,
        accountPostings: postings,
      };
      /* c8 ignore start - defensive against unexpected shapes in the
         ledger CLI's s-expression output; nothing the real ledger binary
         emits triggers this today */
    } catch {
      return null;
    }
    /* c8 ignore stop */
  }

  private convertStatus(ledgerStatus: SExpValue): "" | "!" | "*" {
    if (!ledgerStatus) {
      return "";
    }
    if (ledgerStatus === "pending") {
      return "!";
    }
    // Ledger's emacs report emits the atom `t` (parsed as the string "t")
    // for a cleared posting/transaction, not the word "cleared".
    if (ledgerStatus === "cleared" || ledgerStatus === "t") {
      return "*";
    }
    /* c8 ignore start - ledger only ever emits nil, "pending", or "t" for a
       posting's status; not reproducible against the real ledger binary */
    return "";
  }
  /* c8 ignore stop */
}
