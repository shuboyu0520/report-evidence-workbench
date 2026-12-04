'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');

// In live mode the filing bytes must come from the issuer's HTTPS origin.
// In fault mode only the PDF endpoint is intercepted; no model service is required.
async function run() {
  const [entry,mode='live']=process.argv.slice(2);
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    const posts=[],errors=[],downloads=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.on('request',req=>{
      if(req.method()==='POST')posts.push(req.url());
      if(req.url().endsWith('Annual-Report.pdf')||req.url().endsWith('Annual-Report-to-Shareholders.pdf'))downloads.push(req);
    });
    const feed=await fs.readFile(require.resolve('../docs/studio/finance-daily.json'),'utf8');
    await page.route('**/api/finance/daily',route=>route.fulfill({contentType:'application/json',body:feed}));
    await page.goto(entry);
    await page.locator('#daily-more:visible').click();
    const choose=async text=>page.locator('.daily-question').filter({hasText:text}).click();
    const read=page.locator('#public-filing-read'), stop=page.locator('#query-stop');
    await choose('支付服务收入');
    assert.equal(downloads.length,0);
    if(mode==='faults') {
      const pdf='**/Visa-Fiscal-2024-Annual-Report.pdf';
      const fail=async route=>route.fulfill({status:403,headers:{'Access-Control-Allow-Origin':'*'},body:''});
      await page.route(pdf,fail);await read.click();
      await page.locator('#public-filing-fallback:visible').waitFor();
      assert.match(await page.locator('#report-question').inputValue(),/支付服务收入/);
      assert.equal(await page.locator('#report-source').isVisible(),false);
      await page.unroute(pdf,fail);
      const malformed=async route=>route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},body:'%PDF-1.0\nchanged'});
      await page.route(pdf,malformed);await read.click();
      await page.locator('#public-filing-fallback:visible').waitFor();
      assert.equal(await page.locator('.answer-state').count(),0);
      await page.unroute(pdf,malformed);
      let release,received;
      const expected=new Promise(r=>{received=r;}), waiting=new Promise(r=>{release=r;});
      const slow=async route=>{received();await waiting;await route.abort().catch(()=>{});};
      await page.route(pdf,slow);await read.click();await expected;await stop.click();
      await page.locator('#report-ask-status').getByText(/已停止读取/).waitFor();
      release();await page.unroute(pdf,slow);
      assert.equal(await read.evaluate(n=>document.activeElement===n),true);
      await page.locator('#report-question').fill('我自己的问题');
      assert.equal(await page.locator('#public-filing-choice').isVisible(),false);
      assert.equal(await page.locator('#report-source').isVisible(),false);
      console.log('PASS denied and changed PDF, stopped download, retained question, unrelated edit');
    } else {
      for (const [topic,issuer,expected] of [['支付服务收入','Visa',81],['政府债券持仓','Jackson',131]]) {
        if (issuer==='Jackson') {
          await page.locator('#report-remove').click();
          await page.locator('#report-question').fill('');
          await choose(topic);
        }
        await read.click();
        await page.locator('.answer-state').filter({hasText:'相关原文'}).waitFor({timeout:95000});
        assert.match(await page.locator('#report-source-name').innerText(),new RegExp(issuer));
        const c=page.locator('.citation').filter({has:page.getByRole('link',{name:'原文第 '+expected+' 页',exact:true})});
        const link=c.locator('.citation-heading a');
        const url=await link.getAttribute('href');
        assert.match(url,new RegExp('^https://.*#page='+expected+'$'));
        await link.click();const modal=page.locator('dialog[open]');
        await modal.locator('canvas:visible').waitFor();
        assert.match(await modal.locator('[data-view=position]').innerText(),new RegExp('第 '+expected+' /'));
        await page.keyboard.press('Escape');
        await c.getByRole('button',{name:'摘录到待核对'}).click();
        await c.getByRole('button',{name:'已摘录 · 待核对'}).waitFor();
        console.log('PASS downloaded and verified '+issuer+', cited PDF p.'+expected+', opened and clipped.');
      }
      assert.equal(downloads.length,2);
      await page.reload();
      await page.locator('#finance-notebook > summary').click();
      for(const li of await page.locator('#notebook-items li').all()){
        await li.locator('summary').click();
        assert.match(await li.getByRole('link',{name:/打开公开原文/}).getAttribute('href'),/^https:\/\/s\d+\.q4cdn.com\/.*#page=\d+/);
      }
      const next=page.waitForEvent('download');
      await page.locator('#notebook-format').selectOption('csv');await page.locator('#notebook-export').click();
      const csv=await fs.readFile(await (await next).path(),'utf8');
      assert.match(csv,/Visa-Fiscal-2024-Annual-Report\.pdf#page=81/);
      assert.match(csv,/Annual-Report-to-Shareholders\.pdf#page=131/);
      assert.doesNotMatch(csv,/blob:/);
    }
    assert.deepEqual(posts,[]);assert.deepEqual(errors,[]);
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
