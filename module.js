'use strict';

/**
 * module.js — Persistent Priority Queue
 * -------------------------------------------------------------------------
 * A priority queue that supports insert, extract_min, extract_max, peek,
 * update, delete and is_empty, with its entire state persisted to disk
 * (JSON file) after every mutating operation so the queue survives process
 * restarts.
 *
 * DATA STRUCTURE
 * ---------------
 * Internally the queue keeps:
 *   - `entries` : Map<id, { priority, value, version }>
 *        The single source of truth for every *active* item.
 *   - `minHeap` : binary min-heap (array) of {id, version} references,
 *        ordered by priority ascending — gives O(log n) extract_min.
 *   - `maxHeap` : binary max-heap (array) of {id, version} references,
 *        ordered by priority descending — gives O(log n) extract_max.
 *
 * Every item therefore lives in the `entries` map once, but is referenced
 * from BOTH heaps (a classic "double-ended priority queue" built from two
 * synchronized heaps). This lets us support extract_min AND extract_max
 * efficiently without scanning the whole collection.
 *
 * LAZY DELETION / UPDATE
 * ------------------------
 * Removing an arbitrary element from the middle of a binary heap (as
 * `delete(id)` and `update(id, ...)` require) is not directly O(log n)
 * unless you track each id's index inside the heap array and keep that
 * index up to date across every swap. To keep the implementation simple
 * and easy to reason/discuss, this queue instead uses the well known
 * "lazy deletion" trick (the same idea used internally by Dijkstra
 * implementations built on top of Python's heapq, or Java's
 * PriorityQueue.remove which is O(n) for exactly this reason):
 *
 *   - Every entry has a `version` number.
 *   - `delete(id)` simply removes the id from `entries`. Any heap node
 *     still pointing at that id is now "stale".
 *   - `update(id, ...)` bumps the entry's version, updates priority/value
 *     in `entries`, and pushes NEW heap nodes {id, newVersion} into both
 *     heaps. The old heap nodes (with the old version) are now stale.
 *   - Stale nodes are cheap to detect (id missing from `entries`, or
 *     version mismatch) and are skipped/discarded lazily whenever they
 *     surface at the top of a heap during extract_min/extract_max/peek.
 *
 * This keeps insert/update/delete/peek/extract all at O(log n) amortized
 * (delete itself is O(1); the stale heap node it leaves behind is
 * garbage-collected the next time it would otherwise be returned).
 *
 * PERSISTENCE
 * ------------
 * File-based storage was chosen (over a PostgreSQL-backed store) to keep
 * the submission dependency-free and trivially runnable with nothing but
 * Node.js. After every mutating call the full state (`entries`, both
 * heaps, `nextId`, `activeCount`) is serialized to a JSON file. Writes go
 * to a temp file followed by an atomic rename, so a crash mid-write can
 * never leave a half-written/corrupt state file behind. On construction
 * the queue loads this file back in, so the queue's contents survive
 * process restarts.
 * -------------------------------------------------------------------------
 */

const fs = require('fs');
const path = require('path');

class PersistentPriorityQueue {
  /**
   * @param {string} storagePath path to the JSON file used for persistence.
   */
  constructor(storagePath = './pq_data.json') {
    this.storagePath = path.resolve(storagePath);

    this.entries = new Map(); // id -> { priority, value, version }
    this.minHeap = [];        // [{ id, version }, ...] ordered as min-heap
    this.maxHeap = [];        // [{ id, version }, ...] ordered as max-heap
    this.nextId = 1;
    this.activeCount = 0;

    this._load();
  }

  // ------------------------------------------------------------------
  // Persistence
  // ------------------------------------------------------------------

  _load() {
    if (!fs.existsSync(this.storagePath)) return;
    try {
      const raw = fs.readFileSync(this.storagePath, 'utf-8');
      if (!raw.trim()) return;
      const data = JSON.parse(raw);
      this.entries = new Map(data.entries);
      this.minHeap = data.minHeap || [];
      this.maxHeap = data.maxHeap || [];
      this.nextId = data.nextId || 1;
      this.activeCount = data.activeCount || 0;
    } catch (err) {
      // Corrupt or unreadable state file — start clean rather than crash.
      this.entries = new Map();
      this.minHeap = [];
      this.maxHeap = [];
      this.nextId = 1;
      this.activeCount = 0;
    }
  }

  _save() {
    const data = {
      entries: Array.from(this.entries.entries()),
      minHeap: this.minHeap,
      maxHeap: this.maxHeap,
      nextId: this.nextId,
      activeCount: this.activeCount,
    };
    const tmpPath = `${this.storagePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.storagePath); // atomic on POSIX filesystems
  }

  // ------------------------------------------------------------------
  // Internal heap helpers
  // ------------------------------------------------------------------

  _isValid(node) {
    const e = this.entries.get(node.id);
    return !!e && e.version === node.version;
  }

  _priorityOf(node) {
    const e = this.entries.get(node.id);
    return e ? e.priority : null;
  }

  _swap(heap, i, j) {
    const tmp = heap[i];
    heap[i] = heap[j];
    heap[j] = tmp;
  }

  // Comparator for the min-heap. Stale nodes compare as -Infinity so they
  // always bubble toward the top, where they get cleaned up first.
  _minCmp(a, b) {
    const pa = this._isValid(a) ? this._priorityOf(a) : -Infinity;
    const pb = this._isValid(b) ? this._priorityOf(b) : -Infinity;
    return pa - pb;
  }

  // Comparator for the max-heap (largest priority "wins", so we invert
  // the sign; stale nodes still bubble to the top).
  _maxCmp(a, b) {
    const pa = this._isValid(a) ? this._priorityOf(a) : Infinity;
    const pb = this._isValid(b) ? this._priorityOf(b) : Infinity;
    return pb - pa;
  }

  _siftUp(heap, idx, cmp) {
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (cmp(heap[idx], heap[parent]) < 0) {
        this._swap(heap, idx, parent);
        idx = parent;
      } else {
        break;
      }
    }
  }

  _siftDown(heap, idx, cmp) {
    const n = heap.length;
    for (;;) {
      let best = idx;
      const l = 2 * idx + 1;
      const r = 2 * idx + 2;
      if (l < n && cmp(heap[l], heap[best]) < 0) best = l;
      if (r < n && cmp(heap[r], heap[best]) < 0) best = r;
      if (best === idx) break;
      this._swap(heap, idx, best);
      idx = best;
    }
  }

  // Discards stale nodes sitting at the root of the heap.
  _cleanTop(heap, cmp) {
    while (heap.length && !this._isValid(heap[0])) {
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        this._siftDown(heap, 0, cmp);
      }
    }
  }

  // Cleans stale nodes off the top, then pops (and returns) the valid root.
  _popValidTop(heap, cmp) {
    this._cleanTop(heap, cmp);
    if (!heap.length) return null;
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      this._siftDown(heap, 0, cmp);
    }
    return top;
  }

  _pushBoth(id, version) {
    this.minHeap.push({ id, version });
    this._siftUp(this.minHeap, this.minHeap.length - 1, this._minCmp.bind(this));

    this.maxHeap.push({ id, version });
    this._siftUp(this.maxHeap, this.maxHeap.length - 1, this._maxCmp.bind(this));
  }

  // ------------------------------------------------------------------
  // Public API
  // ------------------------------------------------------------------

  /**
   * Insert a new item with the given priority.
   * @param {number} priority lower value == higher "min" priority.
   * @param {*} value payload to store alongside the priority.
   * @returns {number} the id assigned to this item (needed for update/delete).
   */
  insert(priority, value) {
    if (typeof priority !== 'number' || Number.isNaN(priority)) {
      throw new TypeError('priority must be a finite number');
    }
    const id = this.nextId++;
    this.entries.set(id, { priority, value, version: 0 });
    this.activeCount++;
    this._pushBoth(id, 0);
    this._save();
    return id;
  }

  /**
   * Remove and return the item with the smallest priority.
   * @returns {{id:number, priority:number, value:*}|null}
   */
  extract_min() {
    const node = this._popValidTop(this.minHeap, this._minCmp.bind(this));
    if (!node) {
      this._save();
      return null;
    }
    const e = this.entries.get(node.id);
    const result = { id: node.id, priority: e.priority, value: e.value };
    this.entries.delete(node.id);
    this.activeCount--;
    this._save();
    return result;
  }

  /**
   * Remove and return the item with the largest priority.
   * @returns {{id:number, priority:number, value:*}|null}
   */
  extract_max() {
    const node = this._popValidTop(this.maxHeap, this._maxCmp.bind(this));
    if (!node) {
      this._save();
      return null;
    }
    const e = this.entries.get(node.id);
    const result = { id: node.id, priority: e.priority, value: e.value };
    this.entries.delete(node.id);
    this.activeCount--;
    this._save();
    return result;
  }

  /**
   * Look at (without removing) the item at one end of the queue.
   * @param {'min'|'max'} type which end to peek at. Defaults to 'min'.
   * @returns {{id:number, priority:number, value:*}|null}
   */
  peek(type = 'min') {
    const useMax = type === 'max';
    const heap = useMax ? this.maxHeap : this.minHeap;
    const cmp = (useMax ? this._maxCmp : this._minCmp).bind(this);
    this._cleanTop(heap, cmp);
    if (!heap.length) return null;
    const node = heap[0];
    const e = this.entries.get(node.id);
    return { id: node.id, priority: e.priority, value: e.value };
  }

  /**
   * Update the priority (and optionally the value) of an existing item.
   * @param {number} id id returned by insert().
   * @param {number} newPriority new priority for the item.
   * @param {*} [newValue] optional replacement value; omit to keep the old value.
   * @returns {boolean} true if the item existed and was updated.
   */
  update(id, newPriority, newValue) {
    const e = this.entries.get(id);
    if (!e) return false;
    if (typeof newPriority !== 'number' || Number.isNaN(newPriority)) {
      throw new TypeError('priority must be a finite number');
    }
    e.priority = newPriority;
    if (newValue !== undefined) e.value = newValue;
    e.version += 1;
    this._pushBoth(id, e.version); // old heap nodes become stale, cleaned lazily
    this._save();
    return true;
  }

  /**
   * Delete an item by id, wherever it currently sits in the queue.
   * @param {number} id id returned by insert().
   * @returns {boolean} true if the item existed and was deleted.
   */
  delete(id) {
    if (!this.entries.has(id)) return false;
    this.entries.delete(id);
    this.activeCount--;
    this._save();
    return true;
  }

  /**
   * @returns {boolean} true if the queue currently holds no active items.
   */
  is_empty() {
    return this.activeCount === 0;
  }

  /** @returns {number} number of active items currently in the queue. */
  size() {
    return this.activeCount;
  }
}

module.exports = PersistentPriorityQueue;
