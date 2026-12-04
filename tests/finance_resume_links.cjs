'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

// Pass the combined site's finance page. The public package check exercises the external archive.
const entry = process.argv[2];
const cases = [
  {cohort:'expedia-replay', id:'E09', label:'Expedia', question:'自由现金流'},
  {cohort:'amd', id:'AMD01', label:'AMD', question:'集团营收'}
];
const fragment = sample => '#cohort='+sample.cohort+'&case='+sample.id;

async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({viewport:{width,height:844}});
      const row = page.locator('#linked-case-link');
      for (const sample of cases) {
        const url = entry + fragment(sample);
        await page.goto(url);
        await row.waitFor();
        assert.equal(page.url(),url);
        assert.ok((await row.innerText()).includes(sample.label));
        assert.ok(await page.locator('#daily-title').isVisible());
        assert.ok(await page.locator('#report-question').isEditable());
        const box = await row.boundingBox();
        assert.ok(box.y >= 0 && box.y+box.height <= 844);
        assert.ok(box.x >= 0 && box.x+box.width <= width);
        const archive = new URL('archive-review.html',entry);
        archive.hash = fragment(sample);
        await row.click();
        await page.waitForURL(archive.href);
        await page.waitForFunction(id=>document.getElementById('case-number')?.textContent===id,sample.id);
        assert.equal(await page.locator('#cohort-select').inputValue(),sample.cohort);
        assert.ok((await page.locator('#question').innerText()).includes(sample.question));
        await page.goBack();
        await row.waitFor();
        assert.equal(page.url(),url);
      }
      await page.evaluate(()=>location.hash='daily-brief');
      await row.waitFor({state:'hidden'});
      await page.goBack();
      await row.waitFor();
      await page.goForward();
      await row.waitFor({state:'hidden'});
      await page.goto(entry);
      assert.equal(await row.isVisible(),false);
      await page.close();
    }
    console.log('PASS finance resume entries, matching archive cases, history, clean homepage and first-screen links at 390/1280 px.');
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
