// Organizes ledger files by aligning amounts and sorting by date.
//
// Everything that is not part of a transaction (comments, directives, stray
// lines) travels with the transaction below it when sorting, except for the
// block at the very top of the file, which stays where it is.

import {
  findTransactions,
  isBlank,
  parseHeader,
  parseLeadingDate,
  parsePosting,
  startsWithDate,
  transactionEnd,
} from "./ledgerSyntax";
import { normalizeStatuses } from "./transactionStatus";

interface Transaction {
  date: Date;
  /** Header line followed by the body lines. */
  lines: string[];
  /** Lines between the previous transaction and this one. */
  precedingLines: string[];
}

interface ParsedFile {
  /** Lines pinned to the top of the file. */
  preamble: string[];
  transactions: Transaction[];
  /** Lines after the last transaction. */
  trailing: string[];
}

// Position (0-based) where the decimal point of an amount should appear.
const DECIMAL_ALIGNMENT_COLUMN = 62;

export class LedgerOrganizer {
  static formatLedgerContent(content: string): string {
    return this.processLedgerContent(content, { sort: false });
  }

  static sortLedgerContent(content: string): string {
    return this.processLedgerContent(content, { sort: true });
  }

  private static processLedgerContent(
    content: string,
    options: { sort: boolean },
  ): string {
    const parsed = this.parse(content.split("\n"));
    const first = parsed.transactions[0];

    const ordered = options.sort
      ? // Array.prototype.sort is stable, so same-day transactions keep
        // their relative order.
        [...parsed.transactions].sort(
          (a, b) => a.date.getTime() - b.date.getTime(),
        )
      : parsed.transactions;

    for (const transaction of ordered) {
      transaction.lines = this.alignTransaction(
        normalizeStatuses(transaction.lines),
      );
    }

    const finalContent = this.rebuildContent(
      parsed,
      ordered,
      ordered[0] !== first,
    );

    this.validateContentPreserved(content, finalContent);

    return finalContent;
  }

  private static parse(lines: string[]): ParsedFile {
    const parsed: ParsedFile = { preamble: [], transactions: [], trailing: [] };
    let pending: string[] = [];
    let i = 0;

    while (i < lines.length) {
      if (!startsWithDate(lines[i])) {
        pending.push(lines[i]);
        i++;
        continue;
      }

      const end = transactionEnd(lines, i);
      const transactionLines = lines.slice(i, end + 1);
      transactionLines[0] = transactionLines[0].trimEnd();

      if (parsed.transactions.length === 0) {
        // The top of the file stays put. Only a comment block sitting
        // directly on top of the first transaction belongs to it.
        let attachedFrom = pending.length;
        while (attachedFrom > 0 && pending[attachedFrom - 1].startsWith(";")) {
          attachedFrom--;
        }
        parsed.preamble = pending.slice(0, attachedFrom);
        pending = pending.slice(attachedFrom);
      }

      parsed.transactions.push({
        date: parseLeadingDate(lines[i])!,
        lines: transactionLines,
        precedingLines: pending,
      });
      pending = [];
      i = end + 1;

      // Blank lines after a transaction are only separators; rebuildContent
      // puts exactly one back.
      while (i < lines.length && isBlank(lines[i])) {
        i++;
      }
    }

    // Trailing blank lines carry nothing; the file ends with one newline.
    while (pending.length > 0 && isBlank(pending[pending.length - 1])) {
      pending.pop();
    }
    parsed.trailing = pending;
    return parsed;
  }

  private static alignTransaction(lines: string[]): string[] {
    return lines.map((line, index) => {
      if (index === 0) {
        return line;
      }
      const posting = parsePosting(line);
      // Only plain postings are realigned; comment lines and virtual
      // postings such as (Account) and [Account] are left as written.
      if (!posting || !/^[A-Za-z]/.test(posting.account)) {
        return line;
      }

      const marker = posting.status ? `${posting.status} ` : "";
      let aligned = ` ${marker}${posting.account}`;

      // Everything after the account: the amount and any note.
      const afterAccount = posting.rest.slice(posting.account.length).trim();
      if (!afterAccount) {
        return aligned;
      }

      // Align on the decimal point of the amount, ignoring any in a note.
      const decimalIndex = (posting.amount ?? "").indexOf(".");
      const targetColumn =
        decimalIndex >= 0
          ? DECIMAL_ALIGNMENT_COLUMN - decimalIndex
          : DECIMAL_ALIGNMENT_COLUMN;
      const spaces = Math.max(2, targetColumn - aligned.length);
      aligned += " ".repeat(spaces) + afterAccount;
      return aligned;
    });
  }

  private static rebuildContent(
    parsed: ParsedFile,
    ordered: Transaction[],
    firstMoved: boolean,
  ): string {
    const result: string[] = [...parsed.preamble];

    // If a different transaction now comes first, keep the top block visibly
    // separate from it.
    if (
      firstMoved &&
      result.length > 0 &&
      !isBlank(result[result.length - 1])
    ) {
      result.push("");
    }

    ordered.forEach((transaction, index) => {
      result.push(...transaction.precedingLines, ...transaction.lines);

      // Exactly one blank line between transactions.
      if (index < ordered.length - 1) {
        result.push("");
      }
    });

    if (parsed.trailing.length > 0) {
      if (result.length > 0) {
        result.push("");
      }
      result.push(...parsed.trailing);
    }

    if (result.length === 0) {
      return "";
    }
    return result.join("\n") + "\n";
  }

  /**
   * A last line of defence against losing or corrupting data: organizing may
   * only change whitespace, the order of transactions, and where status
   * markers are written.
   */
  private static validateContentPreserved(
    original: string,
    organized: string,
  ): void {
    // The same characters must be present, ignoring whitespace and the
    // status markers that may move between a header and its postings.
    const characters = (text: string) =>
      text.replace(/\s/g, "").replace(/[*!]/g, "").split("").sort().join("");

    // And each transaction must say the same thing: same header, same
    // postings in the same order, each with the same status in effect.
    const meanings = (text: string) =>
      this.transactionMeanings(text.split("\n")).sort().join("\n\n");

    /* c8 ignore start - only reachable if the organizer has a bug */
    if (characters(original) !== characters(organized)) {
      throw new Error(
        "Content validation failed: organizing would have changed more " +
          "than whitespace, order and status markers.",
      );
    }
    if (meanings(original) !== meanings(organized)) {
      throw new Error(
        "Content validation failed: organizing would have changed the " +
          "meaning of a transaction.",
      );
    }
    /* c8 ignore stop */
  }

  private static transactionMeanings(lines: string[]): string[] {
    const squash = (text: string) => text.replace(/\s/g, "");
    return findTransactions(lines).map(({ start, end }) => {
      const header = parseHeader(lines[start]);
      const parts = [
        header
          ? squash(header.dates + header.afterStatus)
          : squash(lines[start]),
      ];
      for (let i = start + 1; i <= end; i++) {
        const posting = parsePosting(lines[i]);
        parts.push(
          posting && header
            ? `${posting.status || header.status}|${squash(posting.rest)}`
            : squash(lines[i]),
        );
      }
      return parts.join("\n");
    });
  }
}
