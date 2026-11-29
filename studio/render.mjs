// Render the film frame by frame in headless Chrome and encode it with ffmpeg.
// Usage: node studio/render.mjs [--w 1280] [--fps 24] [--out site/media/lily-preview.mp4] [--stills t1,t2,...] [--crf 27]
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? a.concat([[v.slice(2), all[i + 1]]]) : a), []));
const W = +(args.w || 1280), FPS = +(args.fps || 24), DUR = 24, CRF = +(args.crf || 27);
const out = args.out ? path.resolve(args.out) : null;
const stills = args.stills ? args.stills.split(',').map(Number) : [];
const stillDir = path.resolve(args.stillDir || path.join(here, 'debug', 'stills'));
const PORT = 8431;

// static server for the studio folder
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };
const server = http.createServer((req, res) => {
  const p = path.join(here, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  fs.readFile(p, (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' }); res.end(d); } });
}).listen(PORT);

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--disable-gpu-vsync', '--force-device-scale-factor=1', '--hide-scrollbars'],
});
const page = await browser.newPage();
page.on('console', m => { if (m.type() === 'error') console.error('[page]', m.text()); });
page.on('pageerror', e => console.error('[page error]', e.message));
await page.setViewport({ width: W, height: Math.round(W * 941 / 1672 / 2) * 2 });
await page.goto(`http://localhost:${PORT}/scene/index.html?render=1&w=${W}`);
await page.waitForFunction('window.lily && window.lily.ready', { timeout: 120000 });

async function grab(t, type = 'image/jpeg', q = 0.93) {
  const url = await page.evaluate((t, type, q) => { window.lily.render(t); return document.getElementById('c').toDataURL(type, q); }, t, type, q);
  return Buffer.from(url.split(',')[1], 'base64');
}

if (stills.length) {
  fs.mkdirSync(stillDir, { recursive: true });
  for (const t of stills) {
    const buf = await grab(t, 'image/jpeg', 0.92);
    const f = path.join(stillDir, `t${t.toFixed(2).padStart(5, '0')}.jpg`);
    fs.writeFileSync(f, buf); console.log('still', f);
  }
}
if (out) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const H = Math.round(W * 941 / 1672 / 2) * 2;
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-vf', `scale=${W}:${H}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', String(CRF), '-profile:v', 'high',
    '-movflags', '+faststart', '-r', String(FPS), out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const N = Math.round(DUR * FPS);
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    const buf = await grab(i / FPS, 'image/jpeg', 0.95);
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    if (i % 48 === 0) console.log(`frame ${i}/${N}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
  ff.stdin.end();
  await new Promise(r => ff.on('close', r));
  console.log('wrote', out, `${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
await browser.close();
server.close();
