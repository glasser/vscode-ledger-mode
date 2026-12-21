// Data-driven tests for reading the output of `ledger emacs`.
//
// The cases whose names start with "error-" are outputs no real ledger has
// been seen to print. They are here because the reconcile view must report
// them rather than show a list that is quietly wrong.

import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import {
  parseEmacsOutput,
  UnexpectedLedgerOutputError,
} from "../../../src/reconcileLedgerInterface";
import { getTestCaseDirectories } from "../../testUtils";

suite("Reconcile Emacs Output Data Tests", () => {
  for (const testCaseDir of getTestCaseDirectories("reconcile-emacs-output")) {
    test(path.basename(testCaseDir), () => {
      const output = fs.readFileSync(
        path.join(testCaseDir, "output.sexp"),
        "utf8",
      );
      const expected = JSON.parse(
        fs.readFileSync(path.join(testCaseDir, "expected.json"), "utf8"),
      );

      if (expected.error !== undefined) {
        assert.throws(
          () => parseEmacsOutput(output),
          (error: Error) => {
            assert.ok(error instanceof UnexpectedLedgerOutputError);
            assert.ok(
              error.message.startsWith("Could not read ledger's output: "),
              error.message,
            );
            assert.ok(error.message.includes(expected.error), error.message);
            return true;
          },
        );
      } else {
        assert.deepStrictEqual(parseEmacsOutput(output), expected.entries);
      }
    });
  }
});
