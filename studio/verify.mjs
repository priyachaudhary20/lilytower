// Checks the local site and the preview film. Usage: node studio/verify.mjs [http://localhost:8424/]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const URL_ = process.argv[2] || 'http://localhost:8424/';
const OUT = new URL('./debug/verify', import.meta.url).pathname; fs.mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const results = [];
const ok = (name, pass, detail = '') => { results.push({ name, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

async function open(vp, opts = {}) {
  const page = await browser.newPage();
  await page.setViewport(vp);
  if (opts.reduce) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  if (opts.blockAutoplay) await page.evaluateOnNewDocument(() => { const orig = HTMLMediaElement.prototype.play; let first = true; HTMLMediaElement.prototype.play = function () { if (first) { first = false; return Promise.reject(new DOMException('blocked', 'NotAllowedError')); } return orig.call(this); }; });
  await page.goto(URL_, { waitUntil: 'domcontentloaded' });
  return page;
}

// 1. MacBook Air 13" (1440x900) - autoplay, layout, controls
for (const vp of [{ width: 1440, height: 900 }, { width: 1512, height: 982 }, { width: 1920, height: 1080 }, { width: 1470, height: 956, deviceScaleFactor: 2 }]) {
  const page = await open(vp);
  await page.waitForFunction(() => document.getElementById('film').currentTime > 1.0, { timeout: 15000 });
  const s = await page.evaluate(() => {
    const v = document.getElementById('film'), r = v.getBoundingClientRect();
    const sx = r.width / 1672, sy = r.height / 941;
    const inView = (x, y) => { const X = r.left + x * sx, Y = r.top + y * sy; return X >= 0 && X <= innerWidth && Y >= 0 && Y <= innerHeight; };
    return { paused: v.paused, muted: v.muted, t: v.currentTime, rect: [r.left, r.top, r.width, r.height].map(Math.round),
      crownTip: inView(812, 38), crownLeft: inView(395, 80), shard: inView(78, 450), gherkin: inView(1600, 560), plotFront: inView(600, 890), parapetBase: inView(560, 905), quay: inView(1100, 900),
      coverage: Math.min(1, Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) / (innerWidth * innerHeight)),
      framed: v.classList.contains('framed'), backdropPainted: (() => { const d = document.getElementById('backdrop').getContext('2d').getImageData(40, 20, 16, 14).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s > 0; })(),
      text: document.body.innerText.trim(), headings: document.querySelectorAll('h1,h2,h3,nav,header,menu').length,
      buttons: [...document.querySelectorAll('button')].filter(b => !b.hidden && b.offsetParent).map(b => b.getAttribute('aria-label')) };
  });
  const tag = `${vp.width}x${vp.height}${vp.deviceScaleFactor ? '@' + vp.deviceScaleFactor + 'x' : ''}`;
  ok(`[${tag}] autoplays muted`, !s.paused && s.muted && s.t > 1, `t=${s.t.toFixed(2)}`);
  ok(`[${tag}] crown, Shard, Gherkin, plot and parapet all on screen`, s.crownTip && s.crownLeft && s.shard && s.gherkin && s.plotFront && s.parapetBase && s.quay, JSON.stringify(s.rect));
  ok(`[${tag}] film fills page, or sits framed at its sharp size over the blurred live backdrop`, (s.coverage > 0.93 || s.framed) && s.backdropPainted, `film covers ${(s.coverage * 100).toFixed(1)}%${s.framed ? ' (framed for sharpness)' : ''}; backdrop painted: ${s.backdropPainted}`);
  ok(`[${tag}] no headings, menus or text`, s.text === '' && s.headings === 0);
  ok(`[${tag}] only small Pause + Replay controls`, JSON.stringify(s.buttons) === '["Pause","Replay"]', JSON.stringify(s.buttons));
  if (vp.width === 1440) {
    await page.screenshot({ path: `${OUT}/site-1440x900-playing.jpg`, quality: 85 });
    await page.click('#toggle'); await new Promise(r => setTimeout(r, 300));
    const p1 = await page.evaluate(() => ({ paused: document.getElementById('film').paused, label: document.getElementById('toggle').getAttribute('aria-label') }));
    ok('Pause button pauses', p1.paused && p1.label === 'Play');
    await page.click('#replay'); await new Promise(r => setTimeout(r, 500));
    const p2 = await page.evaluate(() => ({ paused: document.getElementById('film').paused, t: document.getElementById('film').currentTime }));
    ok('Replay restarts from the beginning', !p2.paused && p2.t < 1.5, `t=${p2.t.toFixed(2)}`);
  }
  await page.close();
}
// 2. Poster shows immediately
{
  const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 900 });
  await page.setRequestInterception(true);
  page.on('request', r => r.url().endsWith('.mp4') ? setTimeout(() => r.continue(), 4000) : r.continue());
  await page.goto(URL_, { waitUntil: 'domcontentloaded' }); await new Promise(r => setTimeout(r, 600));
  await page.screenshot({ path: `${OUT}/site-poster-before-video.jpg`, quality: 85 });
  const poster = await page.evaluate(() => document.getElementById('film').getAttribute('poster'));
  ok('daylight poster shown before the film loads', poster === 'media/poster-day.jpg', 'screenshot site-poster-before-video.jpg');
  await page.close();
}
// 3. Autoplay blocked -> Play offered
{
  const page = await open({ width: 1440, height: 900 }, { blockAutoplay: true });
  await new Promise(r => setTimeout(r, 1200));
  const b = await page.evaluate(() => ({ big: !document.getElementById('bigplay').hidden, paused: document.getElementById('film').paused }));
  ok('Play button offered when autoplay is blocked', b.big && b.paused);
  await page.screenshot({ path: `${OUT}/site-autoplay-blocked.jpg`, quality: 85 });
  await page.click('#bigplay'); await new Promise(r => setTimeout(r, 700));
  ok('Play button starts the film', await page.evaluate(() => !document.getElementById('film').paused && document.getElementById('bigplay').hidden));
  await page.close();
}
// 4. Reduced motion -> finished night still, optional Play
{
  const page = await open({ width: 1440, height: 900 }, { reduce: true });
  await new Promise(r => setTimeout(r, 1200));
  const s = await page.evaluate(() => { const v = document.getElementById('film'); return { paused: v.paused, t: v.currentTime, poster: v.getAttribute('poster'), big: !document.getElementById('bigplay').hidden }; });
  ok('reduced motion: no autoplay, night still, Play offered', s.paused && s.t === 0 && s.poster === 'media/poster-night.jpg' && s.big);
  await page.screenshot({ path: `${OUT}/site-reduced-motion.jpg`, quality: 85 });
  await page.close();
}
await browser.close();
fs.writeFileSync(`${OUT}/site-results.json`, JSON.stringify(results, null, 2));
console.log(results.every(r => r.pass) ? 'ALL SITE CHECKS PASSED' : 'SOME SITE CHECKS FAILED');
