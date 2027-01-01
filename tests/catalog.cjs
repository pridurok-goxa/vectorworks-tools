// Run with Node and Playwright installed: node tests/catalog.cjs
// Set BROWSER_CHANNEL=msedge to use installed Edge instead of bundled Chromium.
const { chromium } = require('playwright');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

async function checkCatalog() {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL });
  const failures = [];
  try {
    const url = pathToFileURL(resolve(__dirname, '../website/index.html'));
    for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({ colorScheme });
      await page.goto(url.href);
      await page.evaluate(() => document.fonts.ready);
      const download = page.locator('a[download]');
      assert.equal(await download.getAttribute('href'), '../dist/VectorworksLauncherEN.exe');
      assert.equal(await page.locator('a[href="https://github.com/pridurok-goxa/vectorworks-tools"]').count(), 2);
      assert.equal(await page.locator('.card-soon a').count(), 0);

      for (const width of [320, 360, 390, 520, 521, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await download.click({ trial: true });
        const issues = await page.evaluate(() => {
          const errors = [];
          const headers = document.querySelectorAll('.card-head');
          if (headers.length < 2 || getComputedStyle(headers[0]).display !== 'flex') {
            errors.push('missing cards or stylesheet');
          }
          if (document.documentElement.scrollWidth > innerWidth) errors.push('page overflow');
          headers.forEach((row, i) => {
            const rect = row.getBoundingClientRect();
            const [title, badge] = ['h3', '.badge'].map(s => row.querySelector(s));
            for (const item of [title, badge]) {
              const r = item.getBoundingClientRect();
              if (!r.width || !r.height || r.left < rect.left - 1 || r.right > rect.right + 1 ||
                  r.top < rect.top - 1 || r.bottom > rect.bottom + 1 ||
                  item.scrollWidth > item.clientWidth + 1 || item.scrollHeight > item.clientHeight + 1) {
                errors.push('card ' + i + ': ' + item.tagName + ' outside header or clipped');
              }
            }
            const a = title.getBoundingClientRect(), b = badge.getBoundingClientRect();
            if (a.right >= b.left && a.bottom >= b.top) errors.push('card ' + i + ': missing gap');
            if (innerWidth >= 768 && b.top >= a.bottom) errors.push('unexpected desktop wrap');
          });
          return errors;
        });
        if (issues.length) failures.push({ width, colorScheme, issues });
      }
      await page.close();
    }
    assert.deepEqual(failures, []);
    console.log('PASS: 14 viewport and color scheme combinations, both cards, links and download target');
  } finally {
    await browser.close();
  }
}

checkCatalog().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
