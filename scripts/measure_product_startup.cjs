'use strict';
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
const {gzipSync}=require('node:zlib');
const {chromium}=require('playwright');

// Run against independent deployment directories. The server logs bytes written after content encoding.
async function origin(root,limited) {
  const files=new Map(),transfers=[],sending=[];
  const types={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html; charset=utf-8','.css':'text/css',
    '.json':'application/json','.svg':'image/svg+xml','.txt':'text/plain; charset=utf-8','.png':'image/png',
    '.webmanifest':'application/manifest+json','.wasm':'application/wasm'};
  async function replace(root) {
    const next=new Map();
    for(const item of await fs.readdir(root,{recursive:true,withFileTypes:true})) {
      if(!item.isFile()) continue;
      const file=path.join(item.parentPath,item.name),name='/'+path.relative(root,file).split(path.sep).join('/');
      const raw=await fs.readFile(file),type=types[path.extname(file)]||'application/octet-stream';
      const compressed=/text\/|json|svg/.test(type)?gzipSync(raw):null;
      next.set(name,{raw,gzip:compressed?.length<raw.length?compressed:null,type});
    }
    files.clear();
    for(const [name,file] of next)files.set(name,file);
  }
  await replace(root);
  let phase='cold',available=true,serial=0;
  const pending=new Set();
  const drain=setInterval(()=>{
    if(!sending.length)return;
    const quota=Math.max(1,Math.floor(4000/sending.length)); // 200,000 B/s across responses, 20 ms ticks.
    for(const item of sending.slice()) {
      const end=Math.min(item.bytes.length,item.cursor+quota);
      if(!item.res.destroyed)item.res.write(item.bytes.subarray(item.cursor,end));
      item.cursor=end;
      if(end===item.bytes.length || item.res.destroyed) {sending.splice(sending.indexOf(item),1);item.res.end();}
    }
  },20);
  const server=http.createServer((req,res)=>{
    if(!available){req.socket.destroy();return;}
    const pathname=new URL(req.url,'http://localhost').pathname;
    const file=files.get(pathname==='/'?'/index.html':pathname);
    if(!file){res.writeHead(404);res.end();return;}
    const gzip=file.gzip && /gzip/.test(req.headers['accept-encoding']||'');
    const body=gzip?file.gzip:file.raw, id=++serial;
    const entry={id,phase,path:pathname,encoded:body.length,decoded:file.raw.length,owner:'unattributed'};
    pending.add(id);
    res.once('close',()=>pending.delete(id));
    res.once('finish',()=>{transfers.push(entry);pending.delete(id);});
    const start=()=>{
      if(res.destroyed)return;
      res.writeHead(200,{'Content-Type':file.type,'Content-Length':body.length,'Cache-Control':'no-cache','X-QA-Transfer':id,
        ...(gzip?{'Content-Encoding':'gzip'}:{})});
      if(limited)sending.push({res,bytes:body,cursor:0});else res.end(body);
    };
    if(limited)setTimeout(start,120);else start();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return {address:'http://127.0.0.1:'+server.address().port+'/',transfers,pending,replace,setPhase(p){phase=p;},
    online(on){available=on;},async close(){clearInterval(drain);const done=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await done;}};
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function quiet(server) {for(let i=0;i<400;i++){if(!server.pending.size){await pause(150);if(!server.pending.size)return;}await pause(50);}throw Error('network did not settle');}
async function cacheBytes(p) {
  return p.evaluate(async()=>{
    const assets=[];
    for(const name of await caches.keys()){const cache=await caches.open(name);
      for(const request of await cache.keys()){const r=await cache.match(request);assets.push([new URL(request.url).pathname,(await r.arrayBuffer()).byteLength]);}}
    return assets;
  });
}
async function verifyHome(p,product) {
  if(product==='finance') {
    await p.locator('.daily-question').first().click();assert.ok((await p.locator('#report-question').inputValue()).length>3);
  } else {
    await p.locator('#add-first-member').click();await p.locator('#member-name').waitFor();await p.locator('#close-members').click();
  }
}
async function run(browser,root,product,limited,pdf,viewport) {
  const server=await origin(root,limited),context=await browser.newContext({viewport,serviceWorkers:'allow'});
  const page=await context.newPage();page.setDefaultTimeout(80000);
  const ownership=new Map();
  context.on('response',async response=>{
    try{
      if(response.fromServiceWorker())return;
      const id=Number(await response.headerValue('x-qa-transfer'));
      if(id) ownership.set(id,response.request().serviceWorker()?'service-worker':'document');
    }catch{}
  });
  const cdp=await context.newCDPSession(page);
  if(limited)await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
  const facts={product,profile:limited?'1.6 Mbps / 120 ms / 4x page CPU':'loopback',viewport,browser:browser.version()};
  try{
    await page.goto(server.address,{waitUntil:'domcontentloaded'});
    await verifyHome(page,product);facts.coldInteractionMs=Math.round(await page.evaluate(()=>performance.now()));
    await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),null,{timeout:85000});
    await quiet(server);facts.installCompleteMs=Math.round(await page.evaluate(()=>performance.now()));
    facts.coldCache=await cacheBytes(page);
    server.setPhase('warm');await page.reload({waitUntil:'domcontentloaded'});await verifyHome(page,product);
    facts.warmInteractionMs=Math.round(await page.evaluate(()=>performance.now()));await quiet(server);
    if(product==='finance'){
      server.setPhase('offline-sample');server.online(false);
      await page.reload({waitUntil:'domcontentloaded'});await page.locator('#report-example').click();
      await page.locator('#report-answer').filter({hasText:'350,018'}).waitFor();facts.offlineSample=true;
      if(await page.locator('#notebook-format option[value="print"]').count()) {
        await page.locator('#notebook-save').click();await page.locator('#notebook-open').click();
        await page.locator('#notebook-format').selectOption('print');
        await page.locator('#notebook-export').click();
        const preview=page.getByRole('dialog',{name:'打印核对底稿'});
        await preview.getByText('350,018',{exact:false}).first().waitFor();facts.offlinePrintPreview=true;
        await preview.getByRole('button',{name:'返回底稿'}).click();
      }
      await page.locator('#report-file').setInputFiles(pdf);
      await page.locator('#report-question').fill('Alphabet 2026 年第三季度集团合并营收是多少百万美元？');
      if(!facts.coldCache.some(([url])=>url.endsWith('/pdf.min.mjs'))) {
        await page.locator('#report-ask').click();
        const help=page.locator('#report-ask-status').filter({hasText:/联网.*TXT/});
        await help.waitFor();facts.firstOfflinePDF=await help.innerText();
        assert.equal(await page.locator('#report-answer-card').isVisible(),false);
      }
      server.online(true);server.setPhase('pdf');
      await page.locator('#report-ask').click();await page.locator('#report-citations [aria-haspopup="dialog"]').first().click();
      await page.locator('#source-viewer canvas:visible').waitFor();await page.keyboard.press('Escape');
      await quiet(server);facts.featureCache=await cacheBytes(page);
      server.setPhase('offline-pdf');server.online(false);await page.reload({waitUntil:'domcontentloaded'});
      await page.locator('#report-file').setInputFiles(pdf);await page.locator('#report-question').fill('Alphabet 2026 年第三季度集团合并营收是多少百万美元？');
      await page.locator('#report-ask').click();await page.locator('#report-citations [aria-haspopup="dialog"]').first().click();
      await page.locator('#source-viewer canvas:visible').waitFor();facts.offlineUsedPDF=true;
    } else {
      server.setPhase('ocr');await page.locator('#open-receipt').click();
      const receipt=path.join(root,'studio','itemized-receipt-example.png');
      await page.locator('#receipt-image').setInputFiles(receipt);
      await page.waitForFunction(()=>document.querySelector('#cancel-receipt-scan').hidden&&document.querySelector('#receipt-amount').textContent.includes('120.00'),null,{timeout:130000});
      await quiet(server);facts.featureCache=await cacheBytes(page);
      // Close the first receipt intentionally so a restored draft cannot satisfy the offline OCR check.
      await page.locator('#close-receipt').click();
      server.setPhase('offline-ocr');server.online(false);await page.reload({waitUntil:'domcontentloaded'});
      await page.locator('#open-receipt').click();
      assert.equal(await page.locator('#receipt-text').inputValue(),'');
      assert.equal((await page.locator('#receipt-amount').textContent()).trim(),'');
      await page.locator('#receipt-image').setInputFiles(receipt);
      await page.waitForFunction(()=>document.querySelector('#cancel-receipt-scan').hidden&&document.querySelector('#receipt-amount').textContent.includes('120.00'),null,{timeout:130000});facts.offlineUsedOCR=true;
      facts.offlineReceiptAmount=(await page.locator('#receipt-amount').textContent()).trim();
    }
    for(const entry of server.transfers)entry.owner=ownership.get(entry.id)||entry.owner;
    facts.transfers=server.transfers;
    return facts;
  }finally{await context.close();await server.close();}
}

async function main() {
  const [root,product,profile,pdf,report]=process.argv.slice(2);
  if(!root || !['finance','split'].includes(product)||!['local','desktop','mobile'].includes(profile)||!pdf||!report)throw Error('Pass <independent app folder> <finance|split> <local|desktop|mobile> <PDF fixture> <JSON output>.');
  const viewport=profile==='desktop'?{width:1440,height:900}:{width:390,height:844};
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const result=await run(browser,path.resolve(root),product,profile==='mobile',pdf,viewport);
    await fs.writeFile(report,JSON.stringify(result,null,2));
    const phase=name=>result.transfers.filter(s=>s.phase===name).reduce((sum,s)=>sum+s.encoded,0);
    const bg=result.transfers.filter(s=>s.phase==='cold'&&s.owner==='service-worker').reduce((sum,s)=>sum+s.encoded,0);
    console.log(product,profile,'interactive',result.coldInteractionMs,result.warmInteractionMs,'installed',result.installCompleteMs,'bytes cold/warm/pdf/ocr',phase('cold'),phase('warm'),phase('pdf'),phase('ocr'),'background',bg);
  }finally{await browser.close();}
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={origin,quiet,cacheBytes};
