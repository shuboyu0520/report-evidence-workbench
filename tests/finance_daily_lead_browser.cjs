'use strict';
const {strict:assert} = require('node:assert');
const fs = require('node:fs/promises');
const {chromium} = require('playwright');

async function download(page) {
  const next = page.waitForEvent('download');
  await page.locator('#report-download').click();
  return fs.readFile(await (await next).path(),'utf8');
}

async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const address = process.argv[2], network = [];
    const article = 'https://www.federalreserve.gov/newsevents/pressreleases/other20261201a.htm';
    const question = '财报是否单列支付服务收入？若有，在哪个业务分部或附注披露？';
    const daily = {date:new Intl.DateTimeFormat('sv-SE',{timeZone:'Australia/Sydney'}).format(new Date()),
      engine:'editorial',status:'fresh',items:[{title:'支付结算公告',source:'美联储',url:article,question,published_at:'2026-12-01T21:00:00Z'}]};
    for (const width of [390,1280]) {
      const page = await browser.newPage({viewport:{width,height:820},serviceWorkers:'block'});
      await page.route('**/studio/finance-daily.json', route=>route.fulfill({json:daily}));
      page.on('request', r=>{if (r.method()!=='GET' || !r.url().startsWith(new URL(address).origin)) network.push(r.url());});
      await page.goto(address);
      const ask=page.locator('#report-question'), select=page.locator('.daily-question').first();
      await select.click();
      assert.equal(await ask.inputValue(),question);
      assert.equal(await page.locator('#research-article').getAttribute('href'),article);
      assert.match(await page.locator('#research-example').getAttribute('href'),/Visa-Fiscal-2024-Annual-Report\.pdf#page=81$/);
      assert.match(await page.locator('#public-filing-read').innerText(),/Visa 2024 年报/);
      assert.equal(await page.locator('.public-report').isVisible(),false);
      await page.locator('#report-file').setInputFiles({name:'payments.txt',mimeType:'text/plain',
        buffer:Buffer.from('Merchant acquiring services\nProcessing fees are reported as revenue.')});
      assert.equal(await page.locator('#research-guide').isVisible(),false);
      await page.locator('#report-ask').click();
      await page.locator('.answer-state').waitFor();
      const note=await download(page);
      assert.ok(note.indexOf('原文第 1 页') < note.indexOf('选题来源（新闻公告）'));
      assert.ok(note.includes(article));
      assert.doesNotMatch(await page.locator('#report-citations').innerText(),/美联储|支付结算公告/);
      await page.locator('#research-unlink').click();
      assert.equal(await ask.inputValue(),question);
      assert.equal(await page.locator('.answer-state').isVisible(),true);
      assert.ok(!(await download(page)).includes(article));
      await select.click();
      await ask.fill('另一个无关问题');
      assert.equal(await page.locator('#research-lead').isVisible(),false);
      page.once('dialog', d=>d.dismiss());
      await select.click();
      assert.equal(await ask.inputValue(),'另一个无关问题');
      assert.equal(await page.locator('#research-lead').isVisible(),false);
      await page.close();
    }
    assert.deepEqual(network,[]);
    console.log('PASS news to evidence, opt-out, unrelated edit, cancellation, local-only document, mobile and desktop');
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
