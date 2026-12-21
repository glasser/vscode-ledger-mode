// Tests for finding where a date belongs in a ledger file
// (the Insert Date command itself is tested in test/data/insert-date)

import * as assert from "assert";
import { findDatePosition } from "../../src/ledgerDates";

suite("Enhanced Date Insertion Tests", () => {
  suite("findDatePosition Unit Tests", () => {
    test("Should find position between past and future dates", () => {
      const content = `2024-01-01 Past transaction
  Assets:Checking  $100

2024-01-15 Another past
  Assets:Checking  $50

2024-03-01 Future transaction
  Assets:Checking  $200`;

      const testDate = new Date("2024-02-01");
      const position = findDatePosition(content, testDate);

      // Should be at line 5 (the blank line before the future transaction)
      assert.strictEqual(position, 5);
    });

    test("Should find position at beginning when target date is earliest", () => {
      const content = `2024-02-01 Transaction
  Assets:Checking  $100

2024-03-01 Another transaction
  Assets:Checking  $50`;

      const testDate = new Date("2024-01-01");
      const position = findDatePosition(content, testDate);

      // Should be at line 0 (beginning of file)
      assert.strictEqual(position, 0);
    });

    test("Should find position at end when target date is latest", () => {
      const content = `2024-01-01 Transaction
  Assets:Checking  $100

2024-02-01 Another transaction
  Assets:Checking  $50`;

      const testDate = new Date("2024-03-01");
      const position = findDatePosition(content, testDate);

      // Should be at line 5 (past end of file for insertion)
      assert.strictEqual(position, 5);
    });

    test("Should handle empty content", () => {
      const position = findDatePosition("", new Date());
      assert.strictEqual(position, 1);
    });

    test("Should use local date, not UTC date, for positioning", () => {
      // Simulate what happens at e.g. 5 PM PST on Feb 13: UTC is already Feb 14.
      // Create a Date where local day (13th) differs from UTC day (14th).
      // We do this by picking a date at 23:00 UTC, which in any timezone
      // behind UTC (like PST at UTC-8) is the same day, but in UTC+N
      // timezones could be the next day. To make this test timezone-agnostic,
      // we construct the Date from local components and verify it positions
      // based on local date, not UTC.
      const content = `2025-02-12 Past transaction
  Assets:Checking  $100

2025-02-13 Same day transaction
  Assets:Checking  $50

2025-02-14 Future transaction
  Assets:Checking  $200`;

      // Create a Date for Feb 13 at 11 PM local time.
      // The local date is Feb 13, but in UTC this could be Feb 14.
      const targetDate = new Date(2025, 1, 13, 23, 0, 0);
      const position = findDatePosition(content, targetDate);

      // Should position after the Feb 13 entry (line 5, the blank line before
      // Feb 14), NOT after Feb 14 (which would be line 8 / end of file).
      // The old UTC-based code would get this wrong in timezones behind UTC.
      assert.strictEqual(position, 5);
    });

    test("Should prefer blank line before transaction", () => {
      const content = `2024-01-01 Past transaction
  Assets:Checking  $100

2024-03-01 Future transaction
  Assets:Checking  $200`;

      const testDate = new Date("2024-02-01");
      const position = findDatePosition(content, testDate);

      // Should be at line 2 (the blank line before future transaction)
      assert.strictEqual(position, 2);
    });
  });
});
