import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const repo = fileURLToPath(new URL('../../', import.meta.url));
let root, url;
test.beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'vn-browser-test-'));
  const home = path.join(root, 'Codex Home');
  fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
  const event = (type, payload, minute = 0) => ({ timestamp: `2026-06-01T12:0${minute}:00.000Z`, type, payload });
  const rows = [
    event('session_meta', { cwd: '/Users/Alex/Private Project', source: 'cli' }),
    event('turn_context', { model: 'gpt-6.1-sol' }),
    event('event_msg', { type: 'user_message', message: 'Build a private dashboard' }, 1),
    event('event_msg', { type: 'agent_message', message: 'Here is your dashboard.' }, 2),
    event('event_msg', { type: 'token_count', info: { total_token_usage: { total_tokens: 140 }, last_token_usage: { input_tokens: 100, output_tokens: 40 } } }, 2),
  ];
  const timed = [rows[0], rows[1]];
  for (let day = 1; day <= 7; day++) {
    const month = day <= 4 ? '06' : '11';
    const start = Date.parse(`2026-${month}-0${day}T12:00:00Z`);
    const row = (minutes, payload) => ({ timestamp: new Date(start + minutes * 60_000).toISOString(), type: 'event_msg', payload });
    timed.push(row(0, { type: 'task_started', turn_id: `t${day}` }), row(0, rows[2].payload));
    for (let minute = 15; minute <= 180; minute += 15) timed.push({ timestamp: new Date(start + minute * 60_000).toISOString(), type: 'response_item', payload: { type: 'message', role: 'assistant', content: [] } });
    timed.push(row(180, rows[3].payload), row(180, rows[4].payload), row(180, { type: 'task_complete', turn_id: `t${day}` }));
    timed.push({ timestamp: row(180).timestamp, type: 'token_usage_record', payload: {
      response_id: `token-${day}`, usage: { input_tokens: 200_000_000 },
    } });
  }
  fs.writeFileSync(path.join(home, 'sessions', 'rollout-2026-06-01.jsonl'), timed.map(row => JSON.stringify(row)).join('\n'));
  execFileSync(process.execPath, [path.join(repo, 'scripts/codex-wrapped.mjs'), '--codex-home', home, '--out', root, '--name', 'Alex', '--year', '2026', '--no-open'], { stdio: 'pipe' });
  url = pathToFileURL(path.join(root, 'codex-wrapped-2026.html')).href;
});
test.afterAll(() => {
  if (!root) return;
  expect(path.dirname(path.resolve(root))).toBe(path.resolve(os.tmpdir()));
  expect(path.basename(root)).toMatch(/^vn-browser-test-/);
  fs.rmSync(root, { recursive: true, force: true });
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__audio = [];
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function(destination, ...args) {
      const result = connect.call(this, destination, ...args);
      if (destination === this.context.destination) {
        const analyser = this.context.createAnalyser();
        connect.call(this, analyser);
        window.__audio.push({ context: this.context, analyser });
      }
      return result;
    };
  });
});
async function rms(page) {
  return page.evaluate(() => {
    const item = window.__audio[0];
    if (!item) return 0;
    const buffer = new Float32Array(item.analyser.fftSize);
    item.analyser.getFloatTimeDomainData(buffer);
    return Math.sqrt(buffer.reduce((sum, value) => sum + value * value, 0) / buffer.length);
  });
}
async function card(page) {
  await page.goto(url);
  await page.locator('#startBtn').click();
  await page.locator('#btnPause').click();
  const slides = await page.locator('.slide').count();
  for (let i = 1; i < slides; i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('#cardImg')).toHaveJSProperty('naturalWidth', 1080);
}
async function corner(page) {
  return page.locator('#cardImg').evaluate(image => {
    const canvas = document.createElement('canvas'); canvas.width = 1; canvas.height = 1;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    return [...context.getImageData(0, 0, 1, 1).data];
  });
}
test('audio starts after a click, produces samples, mutes, pauses, and resumes', async ({ page, browserName }) => {
  test.skip(process.platform === 'win32' && browserName === 'webkit', 'The Windows WebKit test build has no Web Audio API; macOS CI tests WebKit audio.');
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  expect(await page.evaluate(() => window.__audio.length)).toBe(0);
  await page.locator('#startBtn').click();
  await expect.poll(() => page.evaluate(() => window.__audio[0]?.context.state)).toBe('running');
  await expect.poll(() => rms(page)).toBeGreaterThan(0.001);
  await page.locator('#btnSound').click();
  await expect.poll(() => rms(page)).toBeLessThan(0.0001);
  await page.locator('#btnSound').click();
  await expect.poll(() => rms(page)).toBeGreaterThan(0.001);
  await page.locator('#btnPause').click();
  await expect.poll(() => page.evaluate(() => window.__audio[0].context.state)).toBe('suspended');
  await page.locator('#btnPause').click();
  await expect.poll(() => rms(page)).toBeGreaterThan(0.001);
  expect(errors).toEqual([]);
});
test('unmuting while paused keeps audio paused', async ({ page, browserName }) => {
  test.skip(process.platform === 'win32' && browserName === 'webkit', 'The Windows WebKit test build has no Web Audio API; macOS CI tests WebKit audio.');
  await page.goto(url);
  await page.locator('#startBtn').click();
  await page.locator('#btnPause').click();
  await page.locator('#btnSound').click();
  await page.locator('#btnSound').click();
  await page.waitForTimeout(200);
  await expect.poll(() => page.evaluate(() => window.__audio[0]?.context.state)).toBe('suspended');
});
test('muted start stays silent and first unmute respects pause', async ({ page, browserName }) => {
  test.skip(process.platform === 'win32' && browserName === 'webkit', 'The Windows WebKit test build has no Web Audio API; macOS CI tests WebKit audio.');
  await page.goto(url + '?mute=1');
  await page.locator('#startBtn').click();
  expect(await page.evaluate(() => window.__audio.length)).toBe(0);
  await page.locator('#btnPause').click();
  await page.locator('#btnSound').click();
  await page.waitForTimeout(200);
  await expect.poll(() => page.evaluate(() => window.__audio[0]?.context.state)).toBe('suspended');
  await page.locator('#btnPause').click();
  await expect.poll(() => rms(page)).toBeGreaterThan(0.001);
});
test('audio failure still lets the story play', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { window.AudioContext = class { constructor() { throw new Error('Audio unavailable'); } }; window.webkitAudioContext = undefined; });
  await page.goto(url);
  await page.locator('#startBtn').click();
  await expect(page.locator('.slide.active')).not.toHaveAttribute('data-i', '0');
  await expect(page.locator('#btnSound')).toHaveAttribute('title', /Sound unavailable/);
  expect(errors).toEqual([]);
});
test('a rejected audio resume does not produce an unhandled error', async ({ page, browserName }) => {
  test.skip(process.platform === 'win32' && browserName === 'webkit', 'The Windows WebKit test build has no Web Audio API; macOS CI tests WebKit audio.');
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    (window.AudioContext || window.webkitAudioContext).prototype.resume = () => Promise.reject(new Error('Audio blocked'));
  });
  await page.goto(url);
  await page.locator('#startBtn').click();
  await expect(page.locator('.slide.active')).not.toHaveAttribute('data-i', '0');
  await expect(page.locator('#btnSound')).toHaveAttribute('title', /Sound unavailable/);
  expect(errors).toEqual([]);
});
test('all four themes export a real 1080 by 1920 PNG', async ({ page }, info) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await card(page);
  for (const [theme, color] of [['light', [255, 255, 255, 255]], ['paper', [245, 245, 245, 255]], ['dark', [0, 0, 0, 255]], ['charcoal', [33, 33, 33, 255]]]) {
    await page.getByRole('button', { name: `${theme} theme`, exact: true }).click();
    await expect.poll(() => corner(page)).toEqual(color);
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#saveBtn').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('codex-wrapped-2026.png');
    expect(await download.failure()).toBeNull();
    const target = info.outputPath(`${theme}.png`);
    await download.saveAs(target);
    const png = fs.readFileSync(target);
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(png.readUInt32BE(16)).toBe(1080);
    expect(png.readUInt32BE(20)).toBe(1920);
  }
  expect(errors).toEqual([]);
});
test('rapid theme changes keep the preview and download on the selected theme', async ({ page }) => {
  await card(page);
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    let calls = 0;
    HTMLCanvasElement.prototype.toBlob = function(callback, ...args) {
      const delay = ++calls === 1 ? 500 : 0;
      return original.call(this, blob => setTimeout(() => callback(blob), delay), ...args);
    };
  });
  await page.getByRole('button', { name: 'paper theme', exact: true }).click();
  await page.getByRole('button', { name: 'charcoal theme', exact: true }).click();
  await page.waitForTimeout(700);
  await expect.poll(() => corner(page)).toEqual([33, 33, 33, 255]);
});
test('PNG failure disables stale downloads and changing color retries export', async ({ page }) => {
  await card(page);
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    let first = true;
    HTMLCanvasElement.prototype.toBlob = function(callback, ...args) {
      if (first) { first = false; callback(null); return; }
      return original.call(this, callback, ...args);
    };
  });
  await page.getByRole('button', { name: 'paper theme', exact: true }).click();
  await expect(page.locator('#cardStatus')).toContainText('Could not create the card');
  await expect(page.locator('#saveBtn')).toBeDisabled();
  await expect(page.locator('#shareBtn')).toBeDisabled();
  await page.getByRole('button', { name: 'charcoal theme', exact: true }).click();
  await expect(page.locator('#saveBtn')).toBeEnabled();
  await expect.poll(() => corner(page)).toEqual([33, 33, 33, 255]);
});
test('Share downloads the PNG when file sharing is unsupported', async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(navigator, 'canShare', { value: undefined }); });
  await card(page);
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#shareBtn').click();
  const download = await downloadPromise;
  expect(await download.failure()).toBeNull();
  expect(download.suggestedFilename()).toBe('codex-wrapped-2026.png');
});

test('the story explains token placement and the share card draws only the lower-right badge offline', async ({ page }, info) => {
  const remote = [];
  page.on('request', request => { if (/^https?:/i.test(request.url())) remote.push(request.url()); });
  await page.addInitScript(() => {
    window.__cardText = [];
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, x, y, ...rest) {
      const point = new DOMPoint(x, y).matrixTransform(this.getTransform());
      window.__cardText.push({ text, x: point.x, y: point.y });
      return original.call(this, text, x, y, ...rest);
    };
  });
  await page.goto(url);
  await page.locator('#startBtn').click();
  await page.locator('#btnPause').click();
  const slides = await page.locator('.slide').count();
  for (let i = 1; i < slides; i++) {
    if (await page.locator('.slide.active [data-token-placement]').count()) break;
    await page.keyboard.press('ArrowRight');
  }
  const estimate = page.locator('[data-token-placement]');
  await expect(estimate).toBeVisible();
  await expect(estimate).toContainText('Estimated placement');
  await expect(estimate).toContainText('Top 3.8%');
  await expect(estimate).toContainText('tokens per active day');
  await expect(estimate).toContainText('7 days with recorded usage');
  await expect(estimate).toContainText('Jellyfish');
  await page.locator('#btnPause').click();
  await page.waitForTimeout(1100);
  await page.screenshot({ path: info.outputPath('token-placement.png') });
  for (let i = 0; i < slides; i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('#cardImg')).toHaveJSProperty('naturalWidth', 1080);
  const drawnText = await page.evaluate(() => window.__cardText);
  for (const text of ['Estimated placement', 'Top 3.8%']) {
    const entry = drawnText.find(item => item.text === text);
    expect(entry).toBeDefined();
    expect(entry.x).toBeGreaterThan(540);
    expect(entry.y).toBeGreaterThan(1440);
  }
  expect(drawnText.map(item => item.text).join(' ')).not.toMatch(/Jellyfish|log-normal|tokens per active day|API value/i);
  await expect(page.locator('#saveBtn')).toBeEnabled();
  expect(remote).toEqual([]);
});


test('the story and card use the embedded font and the OpenAI-first hierarchy', async ({ page }, info) => {
  await page.goto(url + '?demo=1');
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [...document.fonts].some(font => font.family === 'Inter' && font.status === 'loaded'))).toBe(true);
  await expect(page.locator('#brandline')).toHaveText('OpenAI Codex');
  for (const [name, width, height] of [['desktop', 1280, 900], ['mobile', 390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(1100);
    await expect(page.locator('#startBtn')).toBeInViewport();
    const bounds = await page.locator('.slide.active .h1').boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    expect(bounds.y + bounds.height).toBeLessThan(height);
    await page.screenshot({ path: info.outputPath(`cover-${name}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('#startBtn').click();
  await page.locator('#btnPause').click();
  const count = await page.locator('.slide').count();
  for (let i = 1; i < count; i++) await page.keyboard.press('ArrowRight');
  await expect(page.locator('#cardImg')).toHaveJSProperty('naturalWidth', 1080);
  await expect(page.locator('.presented img')).toHaveAttribute('alt', 'Viral Nation');
  await expect(page.locator('#saveBtn')).toBeEnabled();
  await page.locator('#btnPause').click();
  await page.waitForTimeout(1100);
  await page.screenshot({ path: info.outputPath('summary-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#saveBtn')).toBeInViewport();
  await page.screenshot({ path: info.outputPath('summary-mobile.png') });
});
