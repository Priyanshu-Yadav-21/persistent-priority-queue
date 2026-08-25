# Persistent Priority Queue

A JavaScript (Node.js) implementation of a priority queue whose state is
persisted to disk (JSON file), so it survives process restarts.

## Requirements

- Node.js (any reasonably recent version, no external dependencies required)

## Files

```
persistent-priority-queue/
|
+-- README.md   # this file
+-- module.js   # main implementation (PersistentPriorityQueue class)
+-- test.js     # runnable demo exercising every operation
```

## Running the demo

```bash
node test.js
```

This inserts/updates/deletes items, extracts from both ends of the queue,
and — to prove persistence actually works — writes data, drops the
in-memory instance, creates a **new** instance pointed at the same file,
and shows the data was reloaded correctly.

## Usage

```js
const PersistentPriorityQueue = require('./module');

const pq = new PersistentPriorityQueue('./pq_data.json');

const id1 = pq.insert(5, 'Fix login bug');     // lower number = more urgent
const id2 = pq.insert(1, 'Fire alarm - evacuate');

pq.peek('min');        // { id, priority, value } of the most urgent item
pq.peek('max');        // { id, priority, value } of the least urgent item

pq.update(id1, 0, 'Fix login bug (CRITICAL)'); // change priority/value
pq.delete(id2);                                // remove an item by id

pq.extract_min();      // removes & returns the smallest-priority item
pq.extract_max();      // removes & returns the largest-priority item

pq.is_empty();          // boolean
```

## Design notes

**Data structure.** Each item lives once in an `entries` map
(`id -> { priority, value, version }`), and is referenced from two
binary heaps — a min-heap and a max-heap — built over `{id, version}`
pairs. Keeping two synchronized heaps (a "double-ended priority queue")
is what lets both `extract_min` and `extract_max` run in `O(log n)`
instead of falling back to a linear scan.

**Update / delete via lazy deletion.** Removing an arbitrary element from
the middle of an array-backed binary heap isn't naturally `O(log n)`
unless every id's current index in the heap is tracked and kept in sync
across every swap. To keep the implementation simple and easy to reason
about, this queue instead uses the classic **lazy deletion** technique
(the same trick used internally by, e.g., Dijkstra implementations built
on Python's `heapq`):

- `delete(id)` just removes `id` from the `entries` map — `O(1)`. Any
  heap node still pointing at that id becomes "stale".
- `update(id, ...)` bumps a per-item `version` counter, writes the new
  priority/value into `entries`, and pushes **new** heap nodes
  `{id, newVersion}`. The old heap nodes are now stale.
- Stale nodes are cheap to detect (id missing, or version mismatch) and
  are discarded lazily whenever they would otherwise surface at the top
  of a heap during `extract_min` / `extract_max` / `peek`.

This keeps `insert`, `update`, `peek`, and `extract_*` all `O(log n)`
amortized, and `delete` itself `O(1)` (its heap cleanup cost is paid
later, lazily, and only once per stale node).

**Persistence.** File-based (JSON) storage was chosen over a
PostgreSQL-backed store to keep the submission dependency-free and
trivially runnable with nothing but Node.js. After every mutating call
the full state (`entries`, both heaps, the id counter, and the active
item count) is serialized to disk. Writes go to a temp file followed by
an atomic rename, so a crash mid-write can never leave a corrupted state
file behind. On construction, the queue loads this file back in if it
exists, so contents survive process restarts.

## Real-world use cases for priority queues

- **OS process/task scheduling** — the scheduler picks the next process
  to run based on priority (and can dynamically re-prioritize, i.e.
  `update`, to avoid starvation).
- **Graph algorithms** — Dijkstra's shortest path and Prim's minimum
  spanning tree both repeatedly extract the frontier node with the
  smallest tentative distance/weight.
- **Event-driven simulation** — a discrete-event simulator processes
  events in timestamp order, always extracting the soonest upcoming
  event next.
- **Bandwidth/QoS management & network routers** — packets are queued
  and dequeued according to priority class (e.g. VoIP traffic before
  bulk file transfer).
- **Alert/incident/ticket triage systems** — exactly the kind of thing
  this assignment's demo models: an incoming stream of tasks/alerts
  where the most urgent one should always be handled next, and
  priorities can shift over time as situations escalate or are resolved.
- **A\* / best-first search** — game AI and pathfinding pick the next
  node to expand based on lowest estimated total cost.
- **Load balancing** — routing incoming requests to whichever worker
  currently has the lowest load, where "lowest load" is tracked as a
  priority that gets `update`d as work completes.
