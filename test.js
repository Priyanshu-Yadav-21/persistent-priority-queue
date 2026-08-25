'use strict';

/**
 * test.js — quick functional walkthrough of module.js
 * Run with: node test.js
 *
 * This is a simple, dependency-free demonstration script (not a formal
 * test framework) that exercises every required operation and also
 * proves persistence works by creating a fresh PersistentPriorityQueue
 * instance pointed at the same file and confirming the data survived.
 */

const fs = require('fs');
const path = require('path');
const PersistentPriorityQueue = require('./module');

const STORAGE_FILE = path.join(__dirname, 'demo_pq_data.json');

// Start from a clean slate so this script is repeatable.
if (fs.existsSync(STORAGE_FILE)) fs.unlinkSync(STORAGE_FILE);

function section(title) {
  console.log(`\n--- ${title} ---`);
}

section('1. Insert items (task queue example: lower number = more urgent)');
let pq = new PersistentPriorityQueue(STORAGE_FILE);

const idFireDrill = pq.insert(1, 'Evacuate building - fire alarm');
const idBugfix = pq.insert(5, 'Fix login bug');
const idRefactor = pq.insert(9, 'Refactor legacy module');
const idDeploy = pq.insert(3, 'Deploy hotfix to production');
console.log('Inserted 4 tasks. Queue size:', pq.size(), '| is_empty:', pq.is_empty());

section('2. Peek at both ends');
console.log('peek(min) ->', pq.peek('min')); // most urgent
console.log('peek(max) ->', pq.peek('max')); // least urgent

section('3. Update a task priority (bug turns out to be critical)');
pq.update(idBugfix, 0, 'Fix login bug (CRITICAL - blocking all users)');
console.log('peek(min) after update ->', pq.peek('min'));

section('4. Delete a task (refactor postponed indefinitely)');
pq.delete(idRefactor);
console.log('Queue size after delete:', pq.size());

section('5. Drain the queue via extract_min (should come out most-urgent first)');
while (!pq.is_empty()) {
  console.log('extract_min ->', pq.extract_min());
}
console.log('is_empty after draining ->', pq.is_empty());

section('6. Re-populate, then drain via extract_max instead');
pq.insert(10, 'Low priority: update docs');
pq.insert(2, 'High priority: security patch');
pq.insert(6, 'Medium priority: add tests');
while (!pq.is_empty()) {
  console.log('extract_max ->', pq.extract_max());
}

section('7. Persistence check: write data, drop the in-memory instance,');
console.log('   create a brand-new instance from the same file, confirm data survives.');
pq.insert(4, 'Persisted task A');
pq.insert(1, 'Persisted task B (most urgent)');
console.log('Before "restart": size =', pq.size());

pq = null; // simulate losing the in-memory instance / process restarting
const pqReloaded = new PersistentPriorityQueue(STORAGE_FILE);
console.log('After "restart": size =', pqReloaded.size());
console.log('peek(min) after reload ->', pqReloaded.peek('min'));

section('8. Edge cases');
const emptyPq = new PersistentPriorityQueue(path.join(__dirname, 'empty_demo.json'));
console.log('extract_min on empty queue ->', emptyPq.extract_min());
console.log('peek on empty queue ->', emptyPq.peek());
console.log('delete on unknown id ->', emptyPq.delete(999));
fs.unlinkSync(path.join(__dirname, 'empty_demo.json'));

console.log('\nAll operations completed successfully.');
