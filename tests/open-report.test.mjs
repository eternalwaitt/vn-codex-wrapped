import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { openReport } from '../scripts/open-report.mjs';

function fake() {
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => { child.killed = true; };
  let call;
  return { child, get call() { return call; }, spawn: (...args) => { call = args; return child; } };
}
test('opening waits for the OS launch result instead of detaching', async () => {
  const f = fake(); let completed = false;
  const result = openReport('/tmp/Alex & Jo/report.html', { platform: 'linux', spawnProcess: f.spawn }).then(() => { completed = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(completed, false);
  assert.deepEqual(f.call.slice(0, 2), ['xdg-open', ['/tmp/Alex & Jo/report.html']]);
  assert.ok(!f.call[2].detached);
  f.child.emit('close', 0);
  await result;
  assert.equal(completed, true);
});
test('macOS opens the literal report path', async () => {
  const f = fake();
  const result = openReport('/Users/Alex/My Report.html', { platform: 'darwin', spawnProcess: f.spawn });
  assert.deepEqual(f.call.slice(0, 2), ['open', ['/Users/Alex/My Report.html']]);
  f.child.emit('close', 0); await result;
});
test('Windows selects the default web browser and safely quotes the report path', async () => {
  const f = fake();
  const result = openReport("C:/Users/Alex's Work & Co/Olá/report.html", { platform: 'win32', spawnProcess: f.spawn });
  assert.equal(f.call[0], 'powershell.exe');
  assert.equal(f.call[1].at(-2), '-EncodedCommand');
  const script = Buffer.from(f.call[1].at(-1), 'base64').toString('utf16le');
  assert.ok(script.includes('UrlAssociations\\https\\UserChoice'));
  assert.ok(script.includes("C:/Users/Alex''s Work & Co/Olá/report.html"));
  assert.ok(script.includes('Start-Process'));
  assert.equal(f.call[2].windowsHide, true);
  f.child.emit('close', 0); await result;
});
test('an unsuccessful launch reports the OS error', async () => {
  const f = fake();
  const result = openReport('/tmp/report.html', { spawnProcess: f.spawn });
  f.child.stderr.emit('data', Buffer.from('No browser is configured'));
  f.child.emit('close', 1);
  await assert.rejects(result, /No browser is configured/);
});
test('a missing opening command is reported', async () => {
  const f = fake();
  const result = openReport('/tmp/report.html', { spawnProcess: f.spawn });
  f.child.emit('error', new Error('Command missing'));
  await assert.rejects(result, /Command missing/);
});
test('a stalled opener times out and is cleaned up', async () => {
  const f = fake();
  const result = openReport('/tmp/report.html', { spawnProcess: f.spawn, timeoutMs: 10 });
  await assert.rejects(result, /did not finish in time/);
  assert.equal(f.child.killed, true);
});
