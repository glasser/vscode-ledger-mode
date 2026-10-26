// Tests for the helpers that keep ledger process fan-out under control

import * as assert from "assert";
import { CoalescingTask, ConcurrencyGate } from "../../src/coalesce";

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

suite("CoalescingTask", () => {
  test("runs once when idle", async () => {
    let runs = 0;
    const task = new CoalescingTask(async () => {
      runs++;
    });
    await task.request();
    assert.strictEqual(runs, 1);
  });

  test("merges a burst of requests into one follow-up run", async () => {
    let runs = 0;
    let release: () => void = () => {};
    const task = new CoalescingTask(async () => {
      runs++;
      await new Promise<void>((r) => (release = r));
    });
    const first = task.request();
    await tick();
    const second = task.request();
    const third = task.request();
    const fourth = task.request();
    assert.strictEqual(second, third, "later requests share one promise");
    assert.strictEqual(third, fourth);
    assert.strictEqual(runs, 1, "nothing starts while a run is in flight");

    release(); // finish run 1 -> the merged rerun starts
    await tick();
    assert.strictEqual(runs, 2);
    release(); // finish run 2
    await Promise.all([first, second, third, fourth]);
    assert.strictEqual(runs, 2, "a burst of four costs two runs");

    const later = task.request();
    await tick();
    assert.strictEqual(runs, 3, "idle again afterwards");
    release();
    await later;
  });

  test("a failing run still allows the queued rerun", async () => {
    let runs = 0;
    const task = new CoalescingTask(async () => {
      runs++;
      if (runs === 1) {
        throw new Error("boom");
      }
    });
    const first = task.request();
    const second = task.request();
    await assert.rejects(first, /boom/);
    await second;
    assert.strictEqual(runs, 2);
  });
});

suite("ConcurrencyGate", () => {
  test("never exceeds its limit and preserves order", async () => {
    const gate = new ConcurrencyGate(2);
    let active = 0;
    let peak = 0;
    const order: number[] = [];
    const releases: Array<() => void> = [];
    const job = (i: number) =>
      gate.run(async () => {
        active++;
        peak = Math.max(peak, active);
        order.push(i);
        await new Promise<void>((r) => releases.push(r));
        active--;
        return i;
      });
    const jobs = [job(1), job(2), job(3), job(4)];
    await tick();
    assert.deepStrictEqual(order, [1, 2], "third and fourth wait");
    releases.shift()!();
    await tick();
    assert.deepStrictEqual(order, [1, 2, 3]);
    releases.shift()!();
    await tick();
    assert.deepStrictEqual(order, [1, 2, 3, 4]);
    releases.shift()!();
    releases.shift()!();
    assert.deepStrictEqual(await Promise.all(jobs), [1, 2, 3, 4]);
    assert.strictEqual(peak, 2);
  });

  test("releases the slot when the callback throws", async () => {
    const gate = new ConcurrencyGate(1);
    await assert.rejects(
      gate.run(async () => {
        throw new Error("nope");
      }),
      /nope/,
    );
    assert.strictEqual(
      await gate.run(async () => "ok"),
      "ok",
      "slot was released",
    );
  });
});
