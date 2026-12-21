// Recurring transaction processor for ledger files.
//
// A transaction whose header carries a `; RECUR:<n><unit>` note (unit is d,
// w, m or y) is a template. Generating copies it forward one period at a
// time up to a target date, appends the copies to the end of the file, and
// moves the note to the last copy so the next run continues from there.

import {
  findTransactions,
  isBlank,
  parseLeadingDate,
  setHeaderStatus,
  setPostingStatus,
} from "./ledgerSyntax";

interface RecurringTransaction {
  lines: string[];
  date: Date;
  period: string;
  lineIndex: number;
}

interface ParsedPeriod {
  value: number;
  unit: string;
}

const RECUR_NOTE = /;\s*RECUR:(\d+)([ymwd])/;
const RECUR_NOTE_WITH_SPACING = /\s*;\s*RECUR:\d+[ymwd]\s*/g;
const LEADING_DATE = /^\d{4}([/-])\d{2}[/-]\d{2}/;

export class RecurringTransactionProcessor {
  async processRecurringTransactions(
    content: string,
    targetDate: Date,
  ): Promise<string> {
    const lines = content.split("\n");
    const recurring = this.findRecurringTransactions(lines);

    const generated: string[][] = [];
    for (const transaction of recurring) {
      const copies = this.generate(transaction, targetDate);
      if (copies.length > 0) {
        // The note moves from the template to the last copy.
        lines[transaction.lineIndex] = lines[transaction.lineIndex].replace(
          RECUR_NOTE_WITH_SPACING,
          "",
        );
        generated.push(...copies);
      }
    }

    if (generated.length === 0) {
      return content;
    }

    // Append with exactly one blank line before each copy, and end the file
    // the way it ended before.
    const endsWithNewline = content.endsWith("\n");
    while (lines.length > 0 && isBlank(lines[lines.length - 1])) {
      lines.pop();
    }
    for (const copy of generated) {
      lines.push("", ...copy);
    }
    return lines.join("\n") + (endsWithNewline ? "\n" : "");
  }

  private findRecurringTransactions(lines: string[]): RecurringTransaction[] {
    const recurring: RecurringTransaction[] = [];

    for (const { start, end } of findTransactions(lines)) {
      const match = lines[start].match(RECUR_NOTE);
      if (!match) {
        continue;
      }
      if (parseInt(match[1], 10) === 0) {
        throw new Error(
          `RECUR period on line ${start + 1} must be at least 1 (found "${match[1]}${match[2]}")`,
        );
      }
      recurring.push({
        lines: lines.slice(start, end + 1),
        date: parseLeadingDate(lines[start])!,
        period: match[1] + match[2],
        lineIndex: start,
      });
    }

    return recurring;
  }

  private generate(
    transaction: RecurringTransaction,
    targetDate: Date,
  ): string[][] {
    const period = this.parsePeriod(transaction.period);
    const separator = transaction.lines[0].match(LEADING_DATE)![1];
    const copies: string[][] = [];
    let currentDate = transaction.date;

    while (true) {
      currentDate = this.addPeriod(currentDate, period);
      if (currentDate > targetDate) {
        break;
      }

      // A copy starts unreconciled, with the new date and without the note.
      const copy = transaction.lines.map((line, index) =>
        index === 0 ? line : setPostingStatus(line, ""),
      );
      const header = copy[0]
        .replace(RECUR_NOTE_WITH_SPACING, "")
        .replace(LEADING_DATE, this.formatDate(currentDate, separator));
      copy[0] = setHeaderStatus(header, "") ?? header;

      copies.push(copy);
    }

    if (copies.length > 0) {
      const last = copies[copies.length - 1];
      last[0] = `${last[0]}  ; RECUR:${transaction.period}`;
    }
    return copies;
  }

  private parsePeriod(period: string): ParsedPeriod {
    const match = period.match(/^(\d+)([ymwd])$/)!;
    return {
      value: parseInt(match[1], 10),
      unit: match[2],
    };
  }

  private addPeriod(date: Date, period: ParsedPeriod): Date {
    const year = date.getFullYear();
    const month = date.getMonth();
    const day = date.getDate();

    switch (period.unit) {
      case "d":
        return new Date(year, month, day + period.value);
      case "w":
        return new Date(year, month, day + period.value * 7);
      case "m": {
        // JavaScript Date constructor handles month overflow automatically
        const result = new Date(year, month + period.value, day);

        // If the day rolled over (e.g., Jan 31 + 1 month = Mar 3),
        // go to last day of target month
        if (result.getDate() !== day) {
          return new Date(year, month + period.value + 1, 0); // Last day of target month
        }

        return result;
      }
      case "y": {
        // Special case: Feb 29 in leap year -> Feb 28 in non-leap year
        if (month === 1 && day === 29) {
          const newYear = year + period.value;
          const isLeapYear =
            (newYear % 4 === 0 && newYear % 100 !== 0) || newYear % 400 === 0;
          if (!isLeapYear) {
            return new Date(newYear, 1, 28); // Feb 28
          }
        }

        return new Date(year + period.value, month, day);
      }
      /* c8 ignore start - period.unit always comes from RECUR_NOTE, whose
         capture only ever produces "y", "m", "w", or "d" */
      default:
        throw new Error(`Unknown period unit: ${period.unit}`);
      /* c8 ignore stop */
    }
  }

  private formatDate(date: Date, separator: string): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return [year, month, day].join(separator);
  }
}
