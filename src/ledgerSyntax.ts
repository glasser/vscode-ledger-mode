// The one place that knows how to read a line of a ledger file and where a
// transaction starts and ends. Every feature builds on these functions so
// that they cannot disagree about the syntax.
//
// The rules follow what the ledger CLI itself does:
// - A transaction starts on a line that begins with a date (`-` or `/`).
// - It continues over the indented, non-blank lines that follow, and ends at
//   the first blank or non-indented line.
// - An indented line whose first character is `;` is a comment, not a posting.
// - "Two spaces or a tab" is the hard separator: it ends an account name, and
//   on a header line a `;` only starts a note when it follows one.

export type Status = "" | "*" | "!";

const DATE = String.raw`\d{4}[/-]\d{2}[/-]\d{2}`;
const STARTS_WITH_DATE = new RegExp(`^${DATE}`);
const HEADER = new RegExp(`^(${DATE})(?:=(${DATE}))?(?=\\s|$)([\\s\\S]*)$`);
const HARD_SEPARATOR = /[ \t]{2,}|\t/;

export interface Header {
  date: string;
  effectiveDate?: string;
  status: Status;
  code?: string;
  payee: string;
  /** The trailing note, starting at its `;`. */
  comment?: string;
  /** Column where the payee text starts. */
  payeeStart: number;
  /** Column just past the payee text (before any note). */
  payeeEnd: number;
  /** The date, or `date=effectiveDate`, exactly as written. */
  dates: string;
  /** Everything after the status marker (or after the dates if none). */
  afterStatus: string;
}

export interface Posting {
  indent: string;
  status: Status;
  /** Everything after the indent and status marker. */
  rest: string;
  account: string;
  amount?: string;
  /** The trailing note, starting at its `;`. */
  comment?: string;
}

/** Whether the line begins a transaction. */
export function startsWithDate(line: string): boolean {
  return STARTS_WITH_DATE.test(line);
}

/** Parses the date at the start of a line as a local-time Date. */
export function parseLeadingDate(line: string): Date | null {
  const match = line.match(STARTS_WITH_DATE);
  if (!match) {
    return null;
  }
  const [year, month, day] = match[0].split(/[/-]/).map(Number);
  return new Date(year, month - 1, day);
}

export function isBlank(line: string): boolean {
  return line.trim() === "";
}

export function isIndented(line: string): boolean {
  return line.startsWith(" ") || line.startsWith("\t");
}

/** An indented line that is only a comment. */
export function isIndentedComment(line: string): boolean {
  return isIndented(line) && line.trimStart().startsWith(";");
}

/**
 * Reads a transaction header. Returns null for anything that is not one we
 * fully understand, and callers that edit headers must then leave the line
 * alone.
 */
export function parseHeader(line: string): Header | null {
  const match = line.match(HEADER);
  if (!match) {
    return null;
  }
  const [, date, effectiveDate, afterDates] = match;
  const dates = effectiveDate ? `${date}=${effectiveDate}` : date;

  const statusMatch = afterDates.match(/^\s+([*!])/);
  const status = (statusMatch ? statusMatch[1] : "") as Status;
  const afterStatus = statusMatch
    ? afterDates.slice(statusMatch[0].length)
    : afterDates;

  const codeMatch = afterStatus.match(/^\s*\(([^)]*)\)/);
  const afterCode = codeMatch
    ? afterStatus.slice(codeMatch[0].length)
    : afterStatus;

  const leadingSpace = afterCode.length - afterCode.trimStart().length;
  const payeeStart = line.length - afterCode.length + leadingSpace;
  const text = afterCode.slice(leadingSpace);

  // A note needs a hard separator before its semicolon; otherwise the
  // semicolon is simply part of the payee.
  const noteAt = text.search(/(?:[ \t]{2,}|\t);/);
  const payeeText = noteAt >= 0 ? text.slice(0, noteAt) : text;
  const comment = noteAt >= 0 ? text.slice(noteAt).trim() : undefined;
  const payee = payeeText.trim();

  const header: Header = {
    date,
    status,
    payee,
    payeeStart,
    payeeEnd: payeeStart + payeeText.trimEnd().length,
    dates,
    afterStatus,
  };
  if (effectiveDate) {
    header.effectiveDate = effectiveDate;
  }
  if (codeMatch && codeMatch[1]) {
    header.code = codeMatch[1];
  }
  if (comment) {
    header.comment = comment;
  }
  return header;
}

/**
 * Rewrites a header line with the given status, touching nothing else.
 * Returns null when the header can't be read, so the caller refuses to edit.
 */
export function setHeaderStatus(line: string, status: Status): string | null {
  const header = parseHeader(line);
  if (!header) {
    return null;
  }
  if (header.status === status) {
    return line;
  }
  const marker = status ? ` ${status}` : "";
  const needsSpace =
    header.afterStatus !== "" && !/^\s/.test(header.afterStatus);
  return `${header.dates}${marker}${needsSpace ? " " : ""}${header.afterStatus}`;
}

/**
 * Reads a posting. Returns null for blank lines, comment lines and anything
 * not indented.
 */
export function parsePosting(line: string): Posting | null {
  if (!isIndented(line) || isBlank(line) || isIndentedComment(line)) {
    return null;
  }
  const match = line.match(/^([ \t]+)(?:([*!])[ \t]*)?([\s\S]*)$/)!;
  const indent = match[1];
  const status = (match[2] || "") as Status;
  const rest = match[3];
  if (rest.trim() === "") {
    return null;
  }

  const separator = rest.search(HARD_SEPARATOR);
  const account = (separator < 0 ? rest : rest.slice(0, separator)).trim();
  const posting: Posting = { indent, status, rest, account };

  if (separator >= 0) {
    const tail = rest.slice(separator).trim();
    const semicolon = tail.indexOf(";");
    const amount = (semicolon < 0 ? tail : tail.slice(0, semicolon)).trim();
    if (amount) {
      posting.amount = amount;
    }
    if (semicolon >= 0) {
      posting.comment = tail.slice(semicolon).trim();
    }
  }
  return posting;
}

/** Rewrites a posting line with the given status, touching nothing else. */
export function setPostingStatus(line: string, status: Status): string {
  const posting = parsePosting(line);
  if (!posting || posting.status === status) {
    return line;
  }
  return `${posting.indent}${status ? `${status} ` : ""}${posting.rest}`;
}

/**
 * Index of the last line of the transaction whose header is at `start`.
 */
export function transactionEnd(lines: string[], start: number): number {
  let end = start;
  while (
    end + 1 < lines.length &&
    isIndented(lines[end + 1]) &&
    !isBlank(lines[end + 1])
  ) {
    end++;
  }
  return end;
}

/**
 * Index of the header of the transaction that the given line belongs to, or
 * -1 if the line is not part of a transaction.
 */
export function transactionStart(lines: string[], index: number): number {
  for (let i = index; i >= 0; i--) {
    if (startsWithDate(lines[i])) {
      return i;
    }
    if (!isIndented(lines[i]) || isBlank(lines[i])) {
      return -1;
    }
  }
  return -1;
}

export interface TransactionRange {
  /** Index of the header line. */
  start: number;
  /** Index of the last line of the transaction. */
  end: number;
}

/** Every transaction in the file, in order. */
export function findTransactions(lines: string[]): TransactionRange[] {
  const transactions: TransactionRange[] = [];
  let i = 0;
  while (i < lines.length) {
    if (startsWithDate(lines[i])) {
      const end = transactionEnd(lines, i);
      transactions.push({ start: i, end });
      i = end + 1;
    } else {
      i++;
    }
  }
  return transactions;
}

/** Splits text into lines the way a VSCode document numbers them. */
export function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}
