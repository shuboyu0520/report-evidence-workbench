'use strict';
// Pass two directories containing finance/ and split/ (delivered ZIPs, update candidate), then an output JSON path.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {chromium}=require('playwright');

async function start(oldSite,freshSite,rootOnly=false){
  let online=true;
  const areas=rootOnly?{root:['/','finance']}:{f1:['/work/financial/','finance'],s1:['/work/bills/','split'],f2:['/preview/financial/','finance'],s2:['/preview/bills/','split']};
  const changed=new Set();
  const kinds={html:'text/html; charset=utf-8',js:'text/javascript',mjs:'text/javascript',css:'text/css',json:'application/json',
    webmanifest:'application/manifest+json',txt:'text/plain; charset=utf-8',png:'image/png',wasm:'application/wasm'};
  const server=http.createServer(async(req,res)=>{
    if(!online){req.socket.destroy();return;}
    const pathname=new URL(req.url,'http://localhost').pathname;
    const mount=Object.entries(areas).find(([,v])=>pathname.startsWith(v[0]));
    if(!mount){res.writeHead(404).end();return;}
    const [label,[sub,product]]=mount;
    const root=path.resolve(changed.has(label)?freshSite:oldSite,product),file=path.resolve(root,pathname.slice(sub.length)||'index.html');
    if(!file.startsWith(root+path.sep)){res.writeHead(404).end();return;}
    try{
      const bytes=await fs.readFile(file);
      res.writeHead(200,{'Content-Type':kinds[path.extname(file).slice(1)]||'application/octet-stream','Cache-Control':'no-store'}).end(bytes);
    }catch{res.writeHead(404).end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address='http://127.0.0.1:'+server.address().port;
  return {base:k=>address+areas[k][0],offline:()=>{online=false;},restore:()=>{online=true;},upgrade:k=>changed.add(k),
    close:async()=>{const done=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await done;}};
}
async function cacheInventory(page){
  return page.evaluate(async()=>{
    const report={};
    for(const key of (await caches.keys()).sort()){
      const c=await caches.open(key),rows=[];
      for(const req of await c.keys()){
        const response=await c.match(req),bytes=await response.arrayBuffer();
        const digest=await crypto.subtle.digest('SHA-256',bytes);
        rows.push([new URL(req.url).pathname,Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')]);
      }
      report[key]=rows.sort((a,b)=>a[0].localeCompare(b[0]));
    }
    return report;
  });
}
async function backup(page){
  await page.locator('#open-backup').click();
  const pending=page.waitForEvent('download');await page.locator('#save-backup').click();
  const data=await fs.readFile(await (await pending).path());
  await page.locator('#close-backup').click();return data;
}
async function register(ctx,url){
  const page=await ctx.newPage();await page.goto(url);
  await page.waitForFunction(()=>navigator.serviceWorker.controller?.state==='activated');
  const session=await ctx.newCDPSession(page);
  const id=await session.send('Page.getAppId'),manifest=await session.send('Page.getAppManifest');
  const values=await page.evaluate(async()=>{
    const link=document.querySelector('link[rel=manifest]').href,raw=await(await fetch(link)).json();
    return {name:raw.name,rawId:raw.id,scope:new URL(raw.scope,link).href,start:new URL(raw.start_url,link).href,
      worker:(await navigator.serviceWorker.ready).scope};
  });
  return {page,manifest:{...values,app:id,parsedId:manifest.manifest?.id,parsedScope:manifest.manifest?.scope}};
}
async function identityMatrix(browser,oldSite,freshSite){
  const results={};
  for(const rootOnly of [true,false]){
    const site=await start(oldSite,freshSite,rootOnly);
    const keys=rootOnly?['root']:['f1','s1','f2','s2'];
    try{
      for(const version of ['old','updated']){
        const context=await browser.newContext();
        try{
          for(const key of keys){
            if(version==='updated')site.upgrade(key);
            const addr=site.base(key),opened=await register(context,addr);
            const expected=version==='old'?new URL('/',addr).href:addr;
            assert.equal(opened.manifest.app.appId,expected);
            assert.equal(opened.manifest.parsedId,expected);
            assert.equal(opened.manifest.scope,addr);
            assert.equal(opened.manifest.worker,addr);
            assert.equal(opened.manifest.start,addr);
            await opened.page.goto(addr+'index.html');
            const session=await context.newCDPSession(opened.page);
            const directFile=(await session.send('Page.getAppId')).appId;
            assert.equal(directFile,expected);
            results[key]||={};
            results[key][version]={directory:addr,appId:opened.manifest.app.appId,indexHtmlAppId:directFile,worker:opened.manifest.worker};
          }
        }finally{await context.close();}
      }
    }finally{await site.close();}
  }
  return results;
}
async function main(){
  const [oldSite,freshSite,report]=process.argv.slice(2);
  const browser=await chromium.launch({channel:'msedge',headless:true});
  const ctx=await browser.newContext({acceptDownloads:true}),site=await start(oldSite,freshSite);
  const out={browser:browser.version(),manifests:{}};const persist=()=>fs.writeFile(report,JSON.stringify(out,null,2));
  try{
    const pages={};
    for(const key of ['f1','s1','f2','s2']){
      const opened=await register(ctx,site.base(key));pages[key]=opened.page;out.manifests[key]=opened.manifest;
      assert.equal(opened.manifest.worker,site.base(key));assert.equal(opened.manifest.start,site.base(key));
    }
    await persist();
    const {f1,s1,f2,s2}=pages;
    await f1.locator('#report-example').click();await f1.locator('#notebook-save').click();
    await f1.locator('#notebook-count').filter({hasText:'1 条'}).waitFor();
    await f2.reload();
    const notes=await f2.locator('#notebook-count').innerText();
    out.sameProduct={financeNoteSeenAtSecondPath:notes.includes('1 条')};
    if(out.sameProduct.financeNoteSeenAtSecondPath){
      await f2.locator('#finance-notebook summary').first().click();
      await f2.locator('#notebook-items button[aria-label^="从底稿移除"]').click();
      await f1.locator('#notebook-count').filter({hasText:'0 条'}).waitFor({state:'attached'});
      out.sameProduct.removalFromSecondPathVisibleInFirst=true;
      await f1.locator('#notebook-save').click();await f1.locator('#notebook-count').filter({hasText:'1 条'}).waitFor();
    }
    await s1.locator('#add-first-member').click();
    for(const name of ['验收甲','验收乙']){
      await s1.locator('#member-name').fill(name);await s1.locator('#add-member').click();
      await s1.locator('#member-list').getByText(name,{exact:true}).waitFor();
    }
    await s1.locator('#close-members').click();await s1.locator('#manual').click();
    await s1.locator('#description').fill('本机验收车费');await s1.locator('#amount').fill('18.00');
    await s1.locator('#currency').selectOption('CNY');await s1.locator('#payer').selectOption({label:'验收甲'});
    await s1.locator('#participants').getByRole('button',{name:'选全组'}).click();await s1.locator('#split-mode').selectOption('equal');
    await s1.locator('#confirm').click();await s1.locator('#ledger').getByText('本机验收车费',{exact:true}).waitFor();
    const sourceBackup=await backup(s1);const parsed=JSON.parse(sourceBackup);
    assert.equal(parsed.entries[0].amount,'18.00');assert.equal(parsed.members.length,2);
    await s2.reload();await s2.locator('#ledger-title').waitFor();await s2.locator('#manage-members').click();
    out.sameProduct.splitMembersAtSecond=await s2.locator('#member-list .roster-name').allTextContents();
    await s2.locator('#close-members').click();const duplicate=JSON.parse(await backup(s2));
    out.sameProduct.backupAtSecondPath={count:duplicate.entries.length,firstAmount:duplicate.entries[0]?.amount,
      sameEntryId:duplicate.entries[0]?.id===parsed.entries[0].id};
    assert.equal(out.sameProduct.financeNoteSeenAtSecondPath,true);
    assert.equal(out.sameProduct.removalFromSecondPathVisibleInFirst,true);
    assert.deepEqual(out.sameProduct.splitMembersAtSecond,['验收甲','验收乙']);
    assert.deepEqual(out.sameProduct.backupAtSecondPath,{count:1,firstAmount:'18.00',sameEntryId:true});
    out.differentProducts={ledgerUIInFinance:await f1.locator('#ledger').count(),notebookUIInSplit:await s1.locator('#finance-notebook').count(),
      splitPresentInFinance:(await f1.request.get(site.base('f1')+'splitagent.html')).status(),
      financePresentInSplit:(await s1.request.get(site.base('s1')+'evidence-review.html')).status()};
    assert.deepEqual(out.differentProducts,{ledgerUIInFinance:0,notebookUIInSplit:0,splitPresentInFinance:404,financePresentInSplit:404});
    await persist();
    // Cache a genuinely loaded optional asset and compare remaining caches byte for byte after changing one sibling.
    for(const key of ['f1','f2','s1','s2'])await pages[key].evaluate(async()=>{
      const response=await fetch('studio/vendor/ocr/eng.traineddata.gz');
      if(!response.ok || (await response.arrayBuffer()).byteLength<1000000)throw Error('test asset unavailable');
    });
    const before=await cacheInventory(s1);site.upgrade('s1');
    await s1.evaluate(async()=>{
      const changed=new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));
      await (await navigator.serviceWorker.ready).update();await changed;
      const worker=navigator.serviceWorker.controller;
      if(worker.state!=='activated')await new Promise(resolve=>worker.addEventListener('statechange',()=>{if(worker.state==='activated')resolve();}));
    });
    const after=await cacheInventory(s1);
    out.upgrade={cacheBefore:Object.keys(before),cacheAfter:Object.keys(after),unmodified:{},changedMount:site.base('s1')};
    for(const key of ['s2','f1','f2']){
      const names=Object.keys(before).filter(k=>k.includes(site.base(key)+':'));
      out.upgrade.unmodified[key]={caches:names.length,equalBytesAndPaths:names.length>0&&names.every(n=>JSON.stringify(before[n])===JSON.stringify(after[n]))};
      assert.equal(out.upgrade.unmodified[key].equalBytesAndPaths,true,'Sibling cache changed: '+key);
    }
    site.offline();
    for(const [key,p] of Object.entries(pages)){
      await p.reload();if(key.startsWith('f'))await p.locator('.daily-question').first().waitFor();
      else await p.locator('#ledger-title').waitFor();
      const available=await p.evaluate(async()=>{const response=await fetch('studio/vendor/ocr/eng.traineddata.gz');return (await response.arrayBuffer()).byteLength;});
      out.upgrade[key+'OfflineAssetBytes']=available;
      assert.ok(available>1000000,'Cached OCR is incomplete at '+key);
    }
    const offlineBackup=JSON.parse(await backup(s1));out.upgrade.upgradedLedgerAmount=offlineBackup.entries[0].amount;
    out.upgrade.retainedFinanceNote=await f1.locator('#notebook-count').textContent();
    out.upgrade.updatedBrowserAppId=(await (await ctx.newCDPSession(s1)).send('Page.getAppId')).appId;
    assert.equal(out.upgrade.updatedBrowserAppId,site.base('s1'));
    assert.equal(out.upgrade.upgradedLedgerAmount,'18.00');
    assert.match(out.upgrade.retainedFinanceNote,/1 条/);
    await persist();
    site.restore();
    const separate=await start(freshSite,freshSite);
    try{
      const finance=(await register(ctx,separate.base('f1'))).page;
      const split=(await register(ctx,separate.base('s1'))).page;
      await finance.locator('#notebook-count').filter({hasText:'0 条'}).waitFor({state:'attached'});
      await split.locator('#add-first-member').click();
      const count=await split.locator('#member-list .roster-name').count();
      assert.equal(count,0);
      out.differentOriginSameProfile={financeCount:await finance.locator('#notebook-count').textContent(),splitMemberCount:count};
      await finance.close();await split.close();
    }finally{await separate.close();}
    const empty=await browser.newContext({acceptDownloads:true}),restore=(await register(empty,site.base('s2'))).page;
    await restore.locator('#open-backup').click();await restore.locator('#backup-file').setInputFiles({name:'own-backup.json',mimeType:'application/json',buffer:sourceBackup});
    await restore.locator('#restore-backup').click();await restore.locator('#backup-message').filter({hasText:'已恢复'}).waitFor();
    await restore.locator('#close-backup').click();await restore.locator('#currency-view').selectOption('CNY');
    await restore.locator('#ledger').getByText('本机验收车费',{exact:true}).waitFor();
    out.restoredInCleanProfile={total:await restore.locator('#total').innerText(),sourceBackupSHA256:createHash('sha256').update(sourceBackup).digest('hex')};
    assert.equal(out.restoredInCleanProfile.total,'CNY 18.00');
    await empty.close();await persist();
    out.identityMatrix=await identityMatrix(browser,oldSite,freshSite);await persist();
    console.log(JSON.stringify({manifests:out.manifests,sameProduct:out.sameProduct,upgrade:out.upgrade.unmodified,restored:out.restoredInCleanProfile},null,2));
  }finally{await ctx.close();await browser.close();await site.close();}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={start,register,identityMatrix};
