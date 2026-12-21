// Changing the cleared (*) and pending (!) markers of a transaction.
//
// A posting's status is its own marker if it has one, otherwise the header's.
// These functions work out the status each posting should end up with and
// then write it the tidiest way: one marker on the header when every posting
// agrees, markers on the individual postings otherwise. Comment lines are
// never postings and are never touched.

import {
  parseHeader,
  parsePosting,
  setHeaderStatus,
  setPostingStatus,
  Status,
} from "./ledgerSyntax";

/**
 * Rewrites one transaction, given as its header line followed by its body
 * lines. `next` is called for each posting with its index in `lines` and the
 * status currently in effect, and returns the status it should have.
 *
 * Returns null, changing nothing, if the header is not one we fully
 * understand.
 */
export function withStatuses(
  lines: string[],
  next: (index: number, current: Status) => Status,
): string[] | null {
  const header = parseHeader(lines[0]);
  if (!header) {
    return null;
  }

  const wanted = new Map<number, Status>();
  for (let i = 1; i < lines.length; i++) {
    const posting = parsePosting(lines[i]);
    if (posting) {
      wanted.set(i, next(i, posting.status || header.status));
    }
  }
  if (wanted.size === 0) {
    return [...lines];
  }

  const distinct = new Set(wanted.values());
  const shared = distinct.size === 1 ? [...distinct][0] : null;

  const result = [...lines];
  result[0] = setHeaderStatus(lines[0], shared ?? "")!;
  for (const [i, status] of wanted) {
    result[i] = setPostingStatus(lines[i], shared === null ? status : "");
  }
  return result;
}

/** Rewrites the markers the tidiest way without changing any status. */
export function normalizeStatuses(lines: string[]): string[] {
  return withStatuses(lines, (_index, current) => current) ?? lines;
}

/** Clears the whole transaction, or unclears it if it has a header marker. */
export function toggleHeader(lines: string[]): string[] | null {
  const header = parseHeader(lines[0]);
  if (!header) {
    return null;
  }
  const target: Status = header.status ? "" : "*";
  const hasPostings = lines.slice(1).some((line) => parsePosting(line));
  if (!hasPostings) {
    return [setHeaderStatus(lines[0], target)!, ...lines.slice(1)];
  }
  return withStatuses(lines, () => target);
}

/** Clears one posting, or unclears it if it is cleared or pending. */
export function togglePosting(lines: string[], index: number): string[] | null {
  if (!parsePosting(lines[index])) {
    return null;
  }
  return withStatuses(lines, (i, current) =>
    i === index ? (current ? "" : "*") : current,
  );
}
