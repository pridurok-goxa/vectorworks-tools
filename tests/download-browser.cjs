// Run with Node and Playwright installed: node tests/download-browser.cjs [--headed]
// BROWSER_CHANNEL=chrome or msedge selects an installed Chromium browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { join, dirname } = require('node:path');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');

const catalog = join(__dirname, '..', 'website');
const original = fs.readFileSync(join(catalog, 'index.html'), 'utf8');
const target = '../dist/VectorworksLauncherEN.exe';
const hash = data => createHash('sha256').update(data).digest('hex');

async function scenario(browser, retry) {
  const name = retry ? 'Vectorworks-Retry.txt' : 'Vectorworks-Check.txt';
  const data = Buffer.from('Vectorworks Tools • проверка загрузки\r\n' + name + '\r\n');
  const html = original.replace(target, '../dist/' + name);
  assert.ok(html !== original && !html.includes(target));
  const statuses = [];
  let expired = false;
  let requests = 0;
  let firstFinished;
  const firstResponse = new Promise(resolve => { firstFinished = resolve; });
  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.url === '/website/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end(html);
    }
    if (req.url === '/website/styles.css') {
      res.setHeader('Content-Type', 'text/css');
      return res.end(fs.readFileSync(join(catalog, 'styles.css')));
    }
    if (req.url !== '/dist/' + name || req.method !== 'GET') return res.writeHead(404).end();
    requests++;
    res.once('finish', () => {
      statuses.push(res.statusCode);
      firstFinished(res.statusCode);
    });
    if (retry && requests === 1) {
      // Model a gateway whose upstream does not deliver headers before its deadline.
      const deadline = AbortSignal.timeout(600);
      deadline.addEventListener('abort', () => {
        expired = deadline.reason.name === 'TimeoutError';
        res.writeHead(504, { 'Content-Type': 'text/plain' }).end('Gateway timeout');
      }, { once: true });
      return;
    }
    res.writeHead(200, {
      'Content-Length': data.length,
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': 'attachment; filename="' + name + '"',
    }).end(data);
  });
  const context = await browser.newContext({ acceptDownloads: true });
  try {
    await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
    const base = 'http://127.0.0.1:' + server.address().port;
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    await page.goto(base + '/website/');
    const link = page.locator('a[download]');
    assert.equal(await link.getAttribute('href'), '../dist/' + name);
    const click = async () => {
      const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
      assert.equal(download.url(), base + '/dist/' + name);
      return download;
    };
    if (retry) {
      const failed = await click();
      assert.equal(await firstResponse, 504);
      assert.ok(expired);
      // Chromium can call a failed download "canceled". Check the response separately.
      assert.ok(await failed.failure());
      assert.equal(await failed.path().catch(() => null), null);
      assert.equal(page.url(), base + '/website/');
      assert.ok(await link.isVisible());
      await page.waitForTimeout(1000);
      assert.equal(requests, 1, 'unexpected additional GET before second click');
      assert.deepEqual(statuses, [504]);
    }
    const download = await click();
    assert.equal(await download.failure(), null);
    assert.equal(requests, retry ? 2 : 1);
    assert.deepEqual(statuses, retry ? [504, 200] : [200]);
    assert.equal(download.suggestedFilename(), name);
    const destination = fs.mkdtempSync(join(dirname(await download.path()), 'named-'));
    const saved = join(destination, download.suggestedFilename());
    await download.saveAs(saved);
    assert.deepEqual(fs.readdirSync(destination), [name]);
    const bytes = fs.readFileSync(saved);
    assert.equal(bytes.length, data.length);
    assert.equal(hash(bytes), hash(data));
    console.log('PASS', statuses.join(' -> '), name, bytes.length, hash(bytes));
  } finally {
    server.close();
    await context.close();
  }
}

async function bounded(browser, retry) {
  let timer;
  try {
    await Promise.race([
      scenario(browser, retry),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Download test exceeded 240 s')), 240000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

(async () => {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL,
    headless: !process.argv.includes('--headed'),
    timeout: 120000,
  });
  try {
    await bounded(browser, false);
    await bounded(browser, true);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
