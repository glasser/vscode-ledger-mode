// Updates reconciliation status markers in a ledger file on disk, for the
// reconcile view. The rules for what the markers become live in
// transactionStatus.ts.

import * as fs from "fs";
import {
  parsePosting,
  Status,
  transactionEnd,
  transactionStart,
} from "./ledgerSyntax";
import { withStatuses } from "./transactionStatus";

export class ReconcileFileEditor {
  constructor(private ledgerFile: string) {}

  /**
   * Sets the status of a set of postings, but only if every one of them
   * currently has the expected status. Nothing is written unless the whole
   * update can be applied.
   *
   * @param postingLineNumbers - 1-based line numbers of postings to update
   * @param expectedCurrentStatus - Status all postings must currently have
   * @param newStatus - New status to set
   * @returns true if the file was updated (or there was nothing to do)
   */
  updatePostingsStatus(
    postingLineNumbers: number[],
    expectedCurrentStatus: Status,
    newStatus: Status,
  ): boolean {
    if (postingLineNumbers.length === 0) {
      return true;
    }

    try {
      const lines = fs.readFileSync(this.ledgerFile, "utf-8").split("\n");

      // Group the postings by the transaction they belong to.
      const selectedByTransaction = new Map<number, Set<number>>();
      for (const lineNumber of postingLineNumbers) {
        const index = lineNumber - 1;
        if (index < 0 || index >= lines.length || !parsePosting(lines[index])) {
          return false;
        }
        const start = transactionStart(lines, index);
        if (start === -1) {
          return false;
        }
        if (!selectedByTransaction.has(start)) {
          selectedByTransaction.set(start, new Set());
        }
        selectedByTransaction.get(start)!.add(index);
      }

      const updates: Array<{ start: number; lines: string[] }> = [];
      for (const [start, selected] of selectedByTransaction) {
        const block = lines.slice(start, transactionEnd(lines, start) + 1);
        let allAsExpected = true;
        const updated = withStatuses(block, (i, current) => {
          if (!selected.has(start + i)) {
            return current;
          }
          if (current !== expectedCurrentStatus) {
            allAsExpected = false;
          }
          return newStatus;
        });
        if (!updated || !allAsExpected) {
          return false;
        }
        updates.push({ start, lines: updated });
      }

      for (const update of updates) {
        lines.splice(update.start, update.lines.length, ...update.lines);
      }
      fs.writeFileSync(this.ledgerFile, lines.join("\n"), "utf-8");
      return true;
    } catch {
      return false;
    }
  }
}
