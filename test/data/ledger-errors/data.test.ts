// Data-driven tests for reading ledger's error output
// Each case has ledger's stderr (stderr.txt) and the problems it should
// turn into (expected.json). An empty file name is what ledger prints when
// it was given the text on stdin, which is how documents are checked.

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { LedgerCli } from "../../../src/ledgerCli";
import { getTestCaseDirectories } from "../../testUtils";

suite("Ledger Error Output Data Tests", () => {
  for (const testCaseDir of getTestCaseDirectories("ledger-errors")) {
    test(path.basename(testCaseDir), () => {
      const stderr = fs.readFileSync(
        path.join(testCaseDir, "stderr.txt"),
        "utf8",
      );
      const expected = JSON.parse(
        fs.readFileSync(path.join(testCaseDir, "expected.json"), "utf8"),
      );

      assert.deepStrictEqual(new LedgerCli().parseErrors(stderr), expected);
    });
  }
});
