// Data-driven tests for the shared ledger syntax functions and for the
// status-marker rules built on them.

import * as assert from "assert";
import {
  findTransactions,
  parseHeader,
  parseLeadingDate,
  parsePosting,
  setHeaderStatus,
  setPostingStatus,
  splitLines,
  transactionStart,
} from "../../../src/ledgerSyntax";
import {
  normalizeStatuses,
  toggleHeader,
  togglePosting,
} from "../../../src/transactionStatus";
import { getJsonTestCases } from "../../testUtils";

// Checks only the fields the test case names, so cases stay short.
function assertFields(actual: object | null, expected: object | null) {
  if (expected === null) {
    assert.strictEqual(actual, null);
    return;
  }
  assert.ok(actual, "expected the line to parse");
  for (const [key, value] of Object.entries(expected)) {
    assert.strictEqual(
      (actual as Record<string, unknown>)[key],
      value,
      `field "${key}"`,
    );
  }
}

suite("Ledger Syntax Data Tests", () => {
  suite("parseHeader", () => {
    for (const testCase of getJsonTestCases("ledger-syntax", "headers.json")) {
      test(testCase.description, () => {
        assertFields(parseHeader(testCase.input), testCase.expected);
      });
    }

    test("fields that are absent are not set at all", () => {
      const header = parseHeader("2024-01-15 Store")!;
      assert.ok(!("effectiveDate" in header));
      assert.ok(!("code" in header));
      assert.ok(!("comment" in header));
    });
  });

  suite("setHeaderStatus", () => {
    for (const testCase of getJsonTestCases(
      "ledger-syntax",
      "set-header-status.json",
    )) {
      test(testCase.description, () => {
        assert.strictEqual(
          setHeaderStatus(testCase.input, testCase.status),
          testCase.expected,
        );
      });
    }
  });

  suite("parsePosting", () => {
    for (const testCase of getJsonTestCases("ledger-syntax", "postings.json")) {
      test(testCase.description, () => {
        assertFields(parsePosting(testCase.input), testCase.expected);
      });
    }

    test("fields that are absent are not set at all", () => {
      const posting = parsePosting(" Assets:Checking")!;
      assert.ok(!("amount" in posting));
      assert.ok(!("comment" in posting));
    });
  });

  suite("setPostingStatus", () => {
    test("adds, changes and removes a marker, keeping the rest", () => {
      assert.strictEqual(setPostingStatus("  A:B  $1", "*"), "  * A:B  $1");
      assert.strictEqual(setPostingStatus("  * A:B  $1", "!"), "  ! A:B  $1");
      assert.strictEqual(setPostingStatus("  !A:B  $1", ""), "  A:B  $1");
    });

    test("leaves the line exactly as written when nothing changes", () => {
      assert.strictEqual(
        setPostingStatus("  *   A:B  $1", "*"),
        "  *   A:B  $1",
      );
    });

    test("never touches a comment line", () => {
      assert.strictEqual(setPostingStatus("  ; note", "*"), "  ; note");
    });
  });

  suite("findTransactions and transactionStart", () => {
    for (const testCase of getJsonTestCases(
      "ledger-syntax",
      "transactions.json",
    )) {
      test(testCase.description, () => {
        const lines: string[] = testCase.lines;
        const found = findTransactions(lines);
        assert.deepStrictEqual(
          found.map(({ start, end }) => [start, end]),
          testCase.expected,
        );

        // Every line must map back to the transaction that contains it, and
        // lines outside any transaction to none.
        lines.forEach((_line, index) => {
          const containing = found.find(
            ({ start, end }) => start <= index && index <= end,
          );
          assert.strictEqual(
            transactionStart(lines, index),
            containing ? containing.start : -1,
            `line ${index}`,
          );
        });
      });
    }
  });

  suite("status markers", () => {
    for (const testCase of getJsonTestCases("ledger-syntax", "status.json")) {
      test(testCase.description, () => {
        const lines: string[] = testCase.lines;
        const before = [...lines];
        const actual =
          testCase.operation === "toggleHeader"
            ? toggleHeader(lines)
            : testCase.operation === "togglePosting"
              ? togglePosting(lines, testCase.index)
              : normalizeStatuses(lines);
        assert.deepStrictEqual(actual, testCase.expected);
        assert.deepStrictEqual(lines, before, "input must not be modified");
      });
    }
  });

  suite("small helpers", () => {
    test("parseLeadingDate reads either separator as a local date", () => {
      for (const line of ["2024-03-05 Store", "2024/03/05 Store"]) {
        const date = parseLeadingDate(line)!;
        assert.strictEqual(date.getFullYear(), 2024);
        assert.strictEqual(date.getMonth(), 2);
        assert.strictEqual(date.getDate(), 5);
        assert.strictEqual(date.getHours(), 0);
      }
      assert.strictEqual(parseLeadingDate(" Assets:Cash"), null);
    });

    test("splitLines handles both line endings", () => {
      assert.deepStrictEqual(splitLines("a\nb\r\nc"), ["a", "b", "c"]);
    });
  });
});
