'use strict';
// Usage: node tests/finance_runtime_upgrade.cjs OLD_SITE NEW_SITE ENTRY ORIGINAL_PDF RESULT_JSON
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {chromium,firefox,webkit}=require('playwright');
const {origin,quiet}=require('../scripts/measure_product_startup.cjs');

async function run(browser,oldSite,newSite,entry,pdf,stale) {
  const site=await origin(oldSite,false),context=await browser.newContext();
  const page=await context.newPage(),address=site.address+entry;
  const runtime='/studio/vendor/pdf';
  try {
    await page.goto(address);
    await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
    const shell=await page.evaluate(async()=>{
      for(const name of await caches.keys()) {
        if(await (await caches.open(name)).match(new URL('studio/vendor/pdf.min.mjs',location.href))) return name;
      }
    });
    assert.ok(shell,'Published old shell includes the vendor reader.');
    if(stale)await page.evaluate(async key=>{
      const old=await caches.open(key);
      for(const file of ['pdf.min.mjs','pdf.worker.min.mjs'])await old.put(new URL('studio/vendor/'+file,location.href),new Response('old component fixture'));
    },shell);
    const cdp=await context.newCDPSession(page);await cdp.send('Network.clearBrowserCache');
    const prev=await page.evaluate(async key=>{
      const c=await caches.open(key),r=await c.match(new URL('studio/vendor/pdf.min.mjs',location.href));
      return r?(await r.arrayBuffer()).byteLength:0;
    },shell);
    assert.equal(prev,stale?21:430331,'The old copy must remain in Cache Storage when the HTTP cache is cleared.');
    await site.replace(newSite);site.setPhase('upgrade');
    await page.evaluate(async()=>{
      const changed=new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
      const registration=await navigator.serviceWorker.ready;
      await registration.update();await changed;
      const worker=navigator.serviceWorker.controller;
      if(worker.state!=='activated')await new Promise(resolve=>worker.addEventListener('statechange',()=>{if(worker.state==='activated')resolve();}));
    });
    await quiet(site);
    const cache=await page.evaluate(async()=>{
      const shells=[];
      for(const name of await caches.keys()) {
        const c=await caches.open(name);
        if(!await c.match(new URL('studio/pdf-runtime.mjs',location.href)))continue;
        const lengths=[];
        for(const file of ['pdf.min.mjs','pdf.worker.min.mjs']) {
          const r=await c.match(new URL('studio/vendor/'+file,location.href));
          lengths.push(r?(await r.arrayBuffer()).byteLength:0);
        }
        shells.push({name,lengths});
      }
      return shells;
    });
    assert.equal(cache.length,1);assert.notEqual(cache[0].name,shell);
    assert.deepEqual(cache[0].lengths,stale?[0,0]:[430331,1244280]);
    const migrations=site.transfers.filter(item=>item.phase==='upgrade'&&item.path.startsWith(runtime));
    assert.equal(migrations.length,0,'Migration must not redownload the reader.');
    site.online(false);site.setPhase('offline');await page.reload();
    await page.locator('#report-file').setInputFiles(pdf);
    await page.locator('#report-question').fill('Alphabet 2026 年第三季度集团合并营收是多少百万美元？');
    await page.locator('#report-ask').click();
    let recovery='';
    if(stale) {
      const help=page.locator('#report-ask-status').filter({hasText:/联网.*TXT/});
      await help.waitFor();recovery=await help.innerText();
      site.online(true);site.setPhase('retry');
      await page.locator('#report-ask').click();
    }
    await page.locator('#report-citations [aria-haspopup="dialog"]').first().waitFor();
    const resultText=await page.locator('#report-answer').innerText();
    await page.locator('#report-citations [aria-haspopup="dialog"]').first().click();
    await page.locator('#source-viewer canvas:visible').waitFor();
    const retryBytes=site.transfers.filter(item=>item.phase==='retry'&&item.path.startsWith(runtime)).map(item=>item.encoded);
    assert.deepEqual(retryBytes,stale?[123504,370147]:[]);
    return {stale,oldShell:shell,newShell:cache[0].name,migratedDecodedBytes:cache[0].lengths,
      upgradePDFTransferCount:migrations.length,samePageRetry:stale,recovery,retryBytes,resultText,originalPageRendered:true};
  }finally {await context.close();await site.close();}
}
async function freshBrowser(engine,root,pdf) {
  const browser=await engine.launch({headless:true}),site=await origin(root,false),context=await browser.newContext();
  const page=await context.newPage();
  try {
    await page.goto(site.address);await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
    await quiet(site);site.online(false);await page.reload();
    await page.locator('#report-file').setInputFiles(pdf);
    await page.locator('#report-question').fill('Alphabet 2026 年第三季度集团合并营收是多少百万美元？');
    await page.locator('#report-ask').click();
    const help=page.locator('#report-ask-status').filter({hasText:/联网.*TXT/});
    await help.waitFor();const recovery=await help.innerText();
    site.online(true);
    const resultText=[];
    for(const offline of [false,true]) {
      if(offline) {
        site.online(false);await page.reload();
        await page.locator('#report-file').setInputFiles(pdf);
        await page.locator('#report-question').fill('Alphabet 2026 年第三季度集团合并营收是多少百万美元？');
      }
      await page.locator('#report-ask').click();
      await page.locator('#report-citations [aria-haspopup="dialog"]').first().waitFor();
      resultText.push(await page.locator('#report-answer').innerText());
      await page.locator('#report-citations [aria-haspopup="dialog"]').first().click();
      await page.locator('#source-viewer canvas:visible').waitFor();await page.keyboard.press('Escape');
    }
    return {engine:engine.name(),version:browser.version(),recovery,samePageRetry:true,
      resultText,reopenedOffline:true};
  }finally {await context.close();await site.close();await browser.close();}
}
async function main() {
  const [oldSite,newSite,entry,pdf,output]=process.argv.slice(2);
  if(entry==='fresh-engines') {
    const results=[];
    for(const engine of [firefox,webkit])results.push(await freshBrowser(engine,newSite,pdf));
    await fs.writeFile(output,JSON.stringify(results,null,2));console.log(JSON.stringify(results));return;
  }
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try {
    const results=[];
    for(const stale of [false,true])results.push(await run(browser,path.resolve(oldSite),path.resolve(newSite),entry,pdf,stale));
    await fs.writeFile(output,JSON.stringify({browser:browser.version(),results},null,2));
    console.log(JSON.stringify(results));
  }finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
