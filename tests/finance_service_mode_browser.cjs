'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');

async function run(){
  const [service,device]=process.argv.slice(2);
  const remote=new URL(service);
  remote.hostname='finance-qa.test';
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,
    args:['--no-proxy-server','--host-resolver-rules=MAP finance-qa.test 127.0.0.1']});
  try {
    const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
    const feed=await fs.readFile(require.resolve('../docs/studio/finance-daily.json'),'utf8');
    await ctx.route('**/api/finance/daily',r=>r.fulfill({contentType:'application/json',body:feed}));
    const page=await ctx.newPage(),posts=[],errors=[];
    page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      const native=AbortSignal.timeout.bind(AbortSignal);
      AbortSignal.timeout=ms=>native(ms===8000 && window.shortClarification ? 100 : ms);
    });
    await page.goto(remote.href);
    assert.equal(await page.locator('#report-runtime').innerText(),'站点服务');
    const permission=page.locator('#service-enabled');
    assert.equal(await permission.isChecked(),false);
    const attach=async name=>page.locator('#report-file').setInputFiles({name,mimeType:'text/plain',
      buffer:Buffer.from('Foreign exchange exposure arises from overseas subscriptions. Exchange rates are monitored monthly.')});
    const ask=async()=>{
      await page.locator('#report-question').fill('Foreign exchange exposure');
      await page.locator('#report-ask').click();
      await page.locator('.answer-state:visible').waitFor();
    };
    await attach('device-only.txt');await ask();
    await page.locator('#service-mode-open').click();
    assert.ok(await permission.evaluate(n=>document.activeElement===n));
    await page.locator('#report-clarify').click();
    await page.locator('#report-suggestion:visible').waitFor();
    assert.deepEqual(posts,[]);
    await permission.check();
    assert.match(await page.locator('#report-runtime-note').innerText(),/finance-qa.test/);
    await ask();
    assert.equal(posts.length,2);
    assert.equal(posts[0],'/reports');
    assert.match(posts[1],/^\/reports\/[0-9a-f]+\/questions$/);
    const questionEndpoint=posts[1];
    let release,started;const wait=new Promise(r=>{release=r;}),seen=new Promise(r=>{started=r;});
    await page.route('**/reports/clarify',async r=>{started();await wait;await r.abort().catch(()=>{});});
    await page.evaluate(()=>{window.shortClarification=true;});
    await page.locator('#report-clarify').click();await seen;
    await page.locator('#report-suggestion:visible').waitFor();
    assert.ok(await permission.isEnabled());release();
    await permission.uncheck();
    await attach('new-stays-local.txt');await ask();
    assert.deepEqual(posts,['/reports',questionEndpoint,'/reports/clarify']);
    await page.goto(service);
    assert.equal(await page.locator('#report-runtime').innerText(),'本机服务');
    assert.equal(await permission.isChecked(),true);
    await page.goto(device);
    assert.equal(await page.locator('#service-mode-open').isVisible(),false);
    assert.equal(await permission.isChecked(),false);
    assert.deepEqual(errors,[]);
    console.log('PASS remote hostname private by default incl. clarification, explicit opt-in uses real API, local timeout fallback, turning off blocks later uploads, correct loopback/device labels');
  } finally {await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
