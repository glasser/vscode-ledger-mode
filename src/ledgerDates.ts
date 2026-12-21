// Dates as typed by a person and as written in a ledger file
// Pure functions: parsing date input, and finding where a date belongs

import * as chrono from "chrono-node";
import { isBlank, parseLeadingDate } from "./ledgerSyntax";

export function formatDateForLedger(date?: Date): string {
  const today = date || new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${year}-${month}-${day} `;
}

/** A date for showing to a person: "2024-01-15 (Monday)". */
export function describeDate(date: Date): string {
  const dayName = date.toLocaleDateString("en-US", { weekday: "long" });
  return `${formatDateForLedger(date).trim()} (${dayName})`;
}

/**
 * Understands a date as a person would type it: natural language ("last
 * wednesday", "3 days ago"), a full date, or just a day of the month,
 * meaning the most recent such day.
 */
export function parseDateString(
  input: string,
  referenceDate?: Date,
): Date | null {
  const trimmed = input.trim();
  if (trimmed === "") {
    return null;
  }

  // A single integer is a day of the month
  if (/^\d{1,2}$/.test(trimmed)) {
    const dayOfMonth = parseInt(trimmed, 10);
    if (dayOfMonth >= 1 && dayOfMonth <= 31) {
      const today = referenceDate || new Date();
      // This month if the day has come (and exists); otherwise go back a
      // month at a time until a month has that day. One always does within
      // three months, and Date handles going back past January.
      let month = today.getMonth() - (dayOfMonth > today.getDate() ? 1 : 0);
      let candidate = new Date(today.getFullYear(), month, dayOfMonth);
      while (candidate.getDate() !== dayOfMonth) {
        month--;
        candidate = new Date(today.getFullYear(), month, dayOfMonth);
      }
      return candidate;
    }
  }

  return chrono.parseDate(trimmed, referenceDate) ?? null;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * The line a transaction dated `targetDate` should be inserted before, to
 * keep the file in date order: the first transaction with a later date (or
 * the blank line above it). After the last line if there is none.
 */
export function findDatePosition(content: string, targetDate: Date): number {
  const lines = content.split("\n");
  const target = startOfDay(targetDate);

  for (let i = 0; i < lines.length; i++) {
    const lineDate = parseLeadingDate(lines[i]);
    if (lineDate && lineDate > target) {
      // Prefer the blank line before the transaction
      return i > 0 && isBlank(lines[i - 1]) ? i - 1 : i;
    }
  }

  // If all dates are in the past, insert at the end
  return content.endsWith("\n") ? lines.length - 1 : lines.length;
}

export interface DateInsertion {
  /** Where to insert `text`. */
  line: number;
  character: number;
  text: string;
  /** Where the cursor goes afterwards: just after the date. */
  cursorLine: number;
  cursorCharacter: number;
}

/**
 * Works out how to start a new transaction dated `targetDate` in the right
 * place, on a line of its own with a blank line on either side.
 */
export function planDateInsertion(
  content: string,
  targetDate: Date,
): DateInsertion {
  const lines = content.split("\n");
  const target = findDatePosition(content, targetDate);
  const date = formatDateForLedger(targetDate);
  const cursorCharacter = date.length;

  if (target >= lines.length) {
    // After a last line that has no newline of its own
    const lastLine = lines[lines.length - 1];
    const newlines = content === "" ? 0 : isBlank(lastLine) ? 1 : 2;
    return {
      line: lines.length - 1,
      character: lastLine.length,
      text: "\n".repeat(newlines) + date + "\n",
      cursorLine: lines.length - 1 + newlines,
      cursorCharacter,
    };
  }

  const blankBefore = target > 0 && !isBlank(lines[target - 1]) ? 1 : 0;
  const blankAfter = isBlank(lines[target]) ? 0 : 1;
  return {
    line: target,
    character: 0,
    text: "\n".repeat(blankBefore) + date + "\n".repeat(1 + blankAfter),
    cursorLine: target + blankBefore,
    cursorCharacter,
  };
}

/** Milliseconds from `now` until the next day starts. */
export function msUntilNextDay(now: Date): number {
  const nextDay = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  );
  return nextDay.getTime() - now.getTime();
}
