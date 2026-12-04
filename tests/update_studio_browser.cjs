'use strict';
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');
const docs = path.resolve(__dirname, '../docs');
const current = fs.readFileSync(path.join(docs,'studio-sw.js'),'utf8');
const modelPath = 'studio/vendor/bge/vocab.txt';
const legacy = "self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));";

async function run() {
  const names=['ocr','bge'].flatMap(group=>fs.readdirSync(path.join(docs,'studio/vendor',group))
    .filter(n=>/\.(?:m?js|onnx|wasm|gz)$/.test(n)||n==='vocab.txt').map(n=>group+'/'+n)).sort();
  const hash=createHash('sha256');
  for(const name of names) {
    hash.update(name);hash.update(Buffer.alloc(1));
    hash.update(createHash('sha256').update(fs.readFileSync(path.join(docs,'studio/vendor',name))).digest());
  }
  const revision=hash.digest('hex').slice(0,12);
  assert.ok(current.includes('models-'+revision),'Bump the model cache digest when a vendor file changes.');
  let worker = legacy, downloads = 0;
  const server = http.createServer((request,response)=>{
    const url=new URL(request.url,'http://localhost');
    const resource=url.pathname.slice(1);
    if(resource==='studio-sw.js') {
      response.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'});response.end(worker);return;
    }
    if(resource===modelPath) downloads++;
    const file=path.resolve(docs,resource||'index.html');
    if(!file.startsWith(docs+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()) {response.writeHead(404).end();return;}
    const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json'};
    response.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
    fs.createReadStream(file).pipe(response);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
    const context=await browser.newContext({viewport:{width:390,height:844}});
    const page=await context.newPage();
    const base='http://127.0.0.1:'+server.address().port+'/';
    await page.goto(base+'evidence-review.html');
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    assert.equal(await page.locator('#studio-update').count(),0);
    await page.evaluate(async modelPath=>{
      const cache=await caches.open('agent-studio:'+new URL('./',location.href).href+':2026-12-04.handovers1');
      await cache.put(modelPath,new Response('previously-downloaded-vocabulary'));
      await cache.put('private-upload.test',new Response('not a model file'));
    },modelPath);
    const text='我的未提交查证问题';
    await page.locator('#report-question').fill(text);
    worker=current;
    await page.evaluate(async()=>{await(await navigator.serviceWorker.ready).update();});
    await page.locator('#studio-update').waitFor();
    assert.equal(await page.locator('#report-question').inputValue(),text);
    await page.locator('#studio-update').getByText('稍后').click();
    assert.equal(await page.locator('#report-question').inputValue(),text);
    await page.waitForFunction(()=>navigator.serviceWorker.controller?.state === 'activated',null,{timeout:15000});
    const cacheState=await page.evaluate(async()=>{
      const keys=await caches.keys();
      const model=await caches.open(keys.find(k=>k.includes(':models-')));
      return {keys,urls:(await model.keys()).map(r=>new URL(r.url).pathname)};
    });
    assert.ok(!cacheState.keys.some(k=>k.endsWith('handovers1')),JSON.stringify(cacheState));
    assert.deepEqual(cacheState.urls,['/'+modelPath]);
    await context.setOffline(true);
    assert.equal(await page.evaluate(async p=>(await fetch(p)).text(),modelPath),'previously-downloaded-vocabulary');
    await page.goto(base+'splitagent.html');
    await page.locator('#add-first-member').waitFor();
    assert.equal(downloads,0);
    console.log('PASS model digest, installation without notice, live upgrade with unsaved input, deferred reload, model-only migration and offline reuse');
  } finally {
    if(browser) await browser.close();
    await new Promise(resolve=>server.close(resolve));
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
