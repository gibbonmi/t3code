---
name: verify-thread-updates
description: "Exhaustively check T3 Code pending thread updates against shell snapshots. Run when changing optimistic command visibility, sequence comparisons, thread grouping or pending IDs in client-runtime."
---

# Verify pending thread updates

A thread must show each of its unacknowledged or newer changes once in queue order, with no replay of changes already in the snapshot. A replay can hide newer server work behind an old optimistic decision. Pending IDs must identify exactly the still-visible updates' targets, even for rows missing from the snapshot. Without a snapshot the ID set is empty.

## Coverage

Last checked at `61b3c351ce9efb77cfd483e82b311fd862bbe2c6`. The check executes `isShown` through `applyPendingThreadUpdates` and `pendingThreadIds` in `packages/client-runtime/src/state/threadCommandQueue.ts`. Inspect their consumers in `packages/client-runtime/src/state/threadLifecycle.ts` (`snapshotAtom` and `pendingThreadIdsAtom`) when the shell contract changes.

Use exhaustive input generation against the TypeScript implementation. No source-level TypeScript proof tool is configured here. This checks the synchronous projection at one instant. It assumes a single environment and command history, unique rows and pure callbacks that preserve the thread ID. It does not prove delivery, outbox durability, actual command effects or unbounded queue behavior.

## Run

From the checkout root with workspace dependencies installed, run this block in Bash (tested on Node 24.24.0). It tries all 11,111 ordered queues of length zero through four over two IDs and five acknowledgement states. Each queue gets four snapshot sequences and all five possible row lists, plus a null-snapshot ID check. The independent table lists which accepted sequences the server has already reflected. Each callback appends its queue index so duplicate, reordered and misdirected applications are observable.

```bash
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { applyPendingThreadUpdates, pendingThreadIds } from "./packages/client-runtime/src/state/threadCommandQueue.ts";

const reflected = [[], [1], [1, 2], [1, 2, 3]];
const layouts = ["", "A", "B", "AB", "BA"];
let cases = 0;
function check(queue) {
  const pending = queue.map(([threadId, ack], index) => ({
    threadId,
    sequence: ack ?? undefined,
    apply: row => ({ ...row, trace: row.trace + index }),
  }));
  assert.deepEqual(pendingThreadIds(null, pending), new Set(), JSON.stringify(queue));
  for (const [snapshotSequence, seen] of reflected.entries()) {
    const traces = new Map();
    queue.forEach(([id, ack], index) => {
      if (!seen.includes(ack)) traces.set(id, (traces.get(id) ?? "") + index);
    });
    for (const layout of layouts) {
      const snapshot = { snapshotSequence, threads: Array.from(layout, id => ({ id, trace: "" })) };
      const context = JSON.stringify({ queue, snapshotSequence, layout });
      const expected = Array.from(layout, id => ({ id, trace: traces.get(id) ?? "" }));
      assert.deepEqual(applyPendingThreadUpdates(snapshot, pending).threads, expected, context);
      assert.deepEqual(pendingThreadIds(snapshot, pending), new Set(traces.keys()), context);
      cases++;
    }
  }
  if (queue.length === 4) return;
  for (const id of "AB") {
    for (const ack of [null, 1, 2, 3, 4]) check([...queue, [id, ack]]);
  }
}
check([]);
assert.equal(cases, 222220);
console.log("PASS", cases, "snapshot cases plus 11111 null snapshots");
JS
```

## Interpret and maintain

Require exit zero and the PASS line. In a failure, read each queue pair as thread ID and accepted sequence (null means waiting). Compare the failing layout and trace to the actual command history. Some inputs overapproximate reachable histories. Distinguish a projection failure from a user-visible bug by tracing whether the queue can occur. Report the failing input and any reachability limits. An import error or incomplete enumeration leaves the check open.

Compare both covered files to the sync commit before relying on a pass. If semantics intentionally change, revise the table, fixtures and bounds from the new contract. In a scratch copy change the strict sequence comparison to include equality. Require failure for a snapshot already containing the update, then rerun the original and require a pass. Advance the sync commit only after reconciling the check with the implementation at that commit.
