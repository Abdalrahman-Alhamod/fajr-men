const tests = [];
export function test(name, fn) { tests.push({ name, fn }); }
export function assert(cond, msg = 'assertion failed') { if (!cond) throw new Error(msg); }
export function assertEqual(actual, expected, msg = '') {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg} expected ${e} but got ${a}`.trim());
}
export async function run() {
  const lines = [];
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); lines.push('PASS ' + t.name); }
    catch (err) { failed++; lines.push('FAIL ' + t.name + ' -- ' + (err && err.message || err)); }
  }
  lines.push(failed ? 'RESULT:FAIL' : 'RESULT:PASS');
  document.getElementById('out').textContent = lines.join('\n');
  try { await fetch('/__done'); } catch (e) {}
}
