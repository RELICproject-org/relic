// Minimal test harness: plain-English PASS/FAIL lines, no dependencies.
'use strict';
const results = [];
let section = '';

function heading(title) { section = title; process.stdout.write('\n' + title + '\n' + '-'.repeat(title.length) + '\n'); }

async function check(description, fn) {
  try {
    const r = await fn();
    if (r === false) throw new Error('condition was false');
    results.push({ section, description, ok: true });
    process.stdout.write('  PASS  ' + description + '\n');
  } catch (e) {
    results.push({ section, description, ok: false, error: e });
    process.stdout.write('  FAIL  ' + description + '\n        ' + (e && e.message ? e.message : e) + '\n');
  }
}

function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function assertThrows(fn, pattern, msg) {
  try { fn(); } catch (e) {
    if (pattern && !pattern.test(String(e && e.message))) throw new Error((msg || 'threw the wrong error') + ': ' + e.message);
    return e;
  }
  throw new Error(msg || 'expected an error, but none was thrown');
}
async function assertRejects(fn, pattern, msg) {
  try { await fn(); } catch (e) {
    if (pattern && !pattern.test(String(e && e.message))) throw new Error((msg || 'threw the wrong error') + ': ' + e.message);
    return e;
  }
  throw new Error(msg || 'expected an error, but none was thrown');
}

function summary() {
  const failed = results.filter(r => !r.ok);
  process.stdout.write('\n' + '='.repeat(60) + '\n');
  if (failed.length === 0) {
    process.stdout.write('ALL ' + results.length + ' CHECKS PASSED.\n');
  } else {
    process.stdout.write(failed.length + ' OF ' + results.length + ' CHECKS FAILED:\n');
    failed.forEach(f => process.stdout.write('  - [' + f.section + '] ' + f.description + '\n'));
  }
  return failed.length === 0;
}

module.exports = { heading, check, assert, assertThrows, assertRejects, summary };
