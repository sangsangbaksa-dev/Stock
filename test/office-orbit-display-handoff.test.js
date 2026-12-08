import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const driver = process.env.MARKET_DESK_PLAYWRIGHT_MODULE;
test('orbit retains source and pause across display-density and rapid viewport handoffs', {
  skip: !driver, timeout: 20000,
}, async t => {
  const { chromium } = await import(driver);
  const browser = await chromium.launch({
    ...(process.env.MARKET_DESK_CHROMIUM ? { executablePath: process.env.MARKET_DESK_CHROMIUM } : {}),
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 480, height: 740 }, deviceScaleFactor: 1 });
  const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
    <link rel="stylesheet" href="/office-orbit.css"><main></main><div style="height:2400px"></div>
    <script type="module">import { mountOfficeOrbit } from '/office-orbit.js';
      window.orbit = mountOfficeOrbit(document.querySelector('main'));
      window.orbit.update({roles:[{id:'risk',label:'위험 검산',status:'review'}]});</script>`;
  const assets = new Map(await Promise.all(['css', 'js'].map(async ext => [
    '/office-orbit.' + ext, { contentType: ext === 'css' ? 'text/css' : 'text/javascript',
      body: await readFile(new URL('../public/office-orbit.' + ext, import.meta.url)) },
  ])));
  assets.set('/', { contentType: 'text/html; charset=utf-8', body: html });
  await page.route('**/*', route => {
    const url = new URL(route.request().url()), asset = assets.get(url.pathname);
    return url.origin === 'https://orbit.test' && asset ? route.fulfill(asset) : route.abort();
  });
  const cdp = await page.context().newCDPSession(page);
  const setDisplay = (width, height, density) => cdp.send('Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: density, mobile: false });
  await page.goto('https://orbit.test/');
  const canvas = page.locator('canvas');
  const source = page.locator('.md-orbit-source');
  const frame = () => canvas.evaluate(n => n.toDataURL());
  // Pure DPR change: neither the CSS viewport nor the observed image changes.
  await page.waitForFunction(() => window.orbit && document.querySelector('canvas').width > 300);
  const base = await canvas.evaluate(n => n.clientWidth);
  await setDisplay(480, 740, 2);
  await page.waitForFunction(base => document.querySelector('canvas').width === base * 2, base, { timeout: 1800 });
  assert.equal(await canvas.evaluate(n => n.clientWidth), base);
  await page.getByRole('button', { name:'회전 일시정지' }).click();
  await page.evaluate(() => scrollTo(0, 1550));
  await page.waitForTimeout(130);
  const paused = await frame();
  await page.evaluate(() => window.orbit.update({roles:[{id:'risk',label:'계좌 손실 검산',status:'blocked'}]}));
  for (const [w,h,d] of [[844,390,3],[360,740,2],[900,600,1],[390,750,3]]) {
    await setDisplay(w,h,d);
  }
  await page.waitForTimeout(130);
  assert.equal(await frame(), paused, 'offscreen resize storm must not repaint');
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForFunction(() => {
    const n = document.querySelector('canvas');
    return n.clientWidth < 390 && n.width === n.clientWidth * 2;
  });
  assert.equal(await page.getByRole('button',{name:'회전 시작'}).count(),1);
  assert.equal(await page.locator('.md-orbit-state').innerText(),'차단');
  assert.equal(await page.locator('.md-orbit-name').innerText(),'계좌 손실 검산');
  assert.match(await source.innerText(),/전달된 상태 기준/);
  const restored = await frame();
  await page.waitForTimeout(160);
  assert.equal(await frame(),restored,'manual pause survives offscreen and resize');
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.ok(await page.getByRole('button',{name:/기기 설정/}).isDisabled());
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.getByRole('button',{name:'회전 시작'}).click();
  await page.waitForFunction(previous => document.querySelector('canvas').toDataURL() !== previous, restored);

  // At large text zoom the label must remain readable, not just in its title
  // tooltip (which is unavailable to touch-only readers).
  await setDisplay(320, 700, 2);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
    window.orbit.update({roles:[
      {id:'review',label:'가격 및 업종 집중도 위험 담당',status:'active'},
      {id:'equity',label:'PortfolioExposureReview',status:'complete'},
    ]});
  });
  const layout = await page.locator('.md-orbit-name').evaluateAll(nodes => nodes.map(n => ({
    visible:n.clientWidth, required:n.scrollWidth,
    wrapped:n.getBoundingClientRect().height > parseFloat(getComputedStyle(n).fontSize)*1.8,
  })));
  assert.equal(layout.length,2);
  assert.ok(layout.every(n => n.required <= n.visible && n.wrapped),JSON.stringify(layout));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),320);
  assert.ok((await page.getByRole('button').boundingBox()).height >= 44);
});
