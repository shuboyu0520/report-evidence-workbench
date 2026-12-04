'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function checkPages() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const results = [];
    const products = [
      { name: 'finance', url: process.argv[2], field: '#report-question', brandSelector: 'a.brand', path: '/evidence-review.html' },
      { name: 'split', url: process.argv[3], field: '#expense-text', brandSelector: 'a.wordmark', path: '/splitagent.html' },
    ];
    for (const product of products) {
      const page = await context.newPage();
      const origin = new URL(product.url);
      assert.ok(![18764, 18765].includes(Number(origin.port)));
      await page.route('**/*', route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
      await page.goto(product.url);
      await page.locator(product.field).waitFor();
      const links = await page.locator('header nav a').evaluateAll(anchors =>
        anchors.map(link => ({ label: link.textContent.trim(), target: link.getAttribute('href') })));
      assert.ok(links.length && links.every(link => link.target.startsWith('#')));
      const brandUrl = new URL(await page.locator(product.brandSelector).getAttribute('href'), product.url);
      assert.equal(brandUrl.origin, origin.origin);
      assert.equal(brandUrl.pathname, product.path);
      results.push({ name: product.name, title: await page.title(), brand: brandUrl.pathname + brandUrl.search, links });
      await page.close();
    }
    console.log(JSON.stringify(results));
  } finally {
    await browser.close();
  }
}

checkPages().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
