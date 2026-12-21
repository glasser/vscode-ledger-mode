// Data-driven tests for the check that stands between the organizer and the
// file: each case is a pair of texts, and whether the second may replace
// the first.
//
// The organizer itself never produces the refused pairs (that would be a
// bug in it), so they are written by hand here.

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { LedgerOrganizer } from "../../../src/ledgerOrganizer";
import { getTestCaseDirectories } from "../../testUtils";

suite("Organize Validation Data Tests", () => {
  for (const testCaseDir of getTestCaseDirectories("organize-validation")) {
    test(path.basename(testCaseDir), () => {
      const read = (name: string) =>
        fs.readFileSync(path.join(testCaseDir, name), "utf8");
      const original = read("original.ledger");
      const organized = read("organized.ledger");
      const config = JSON.parse(read("config.json"));
      const check = () =>
        LedgerOrganizer.validateContentPreserved(original, organized);

      if (config.error === null) {
        check();
      } else {
        assert.throws(check, (error: Error) => {
          assert.ok(error.message.includes(config.error), error.message);
          return true;
        });
      }
    });
  }
});
