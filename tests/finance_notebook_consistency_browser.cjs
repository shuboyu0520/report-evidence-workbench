'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {createHash,randomBytes}=require('node:crypto');
const {chromium}=require('playwright');
const [entry,dir,mode]=process.argv.slice(2);
if(!dir)throw Error('Pass local device page and a scratch directory for isolated QA.');
if(!['127.0.0.1','localhost'].includes(new URL(entry).hostname))throw Error('Use a local test origin.');
const hash=x=>createHash('sha256').update(x).digest('hex');
const pack=entries=>({name:'合成底稿.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'finance-evidence-notebook',version:1,entries}))});
const prior={outcome:'仍缺依据',revision:1,comment:'稿件 A 的原始人工备注',updatedAt:'2026-01-15T10:00:00.000Z'};
const seed={question:'起始资料',source:'合成原件.txt',note:'合成源行',kind:'passage',review:prior,citations:[{page:1,quote:'合成源行',url:''}]};
async function notebook(page){
  if(!await page.locator('#finance-notebook').evaluate(n=>n.open))await page.locator('#finance-notebook > summary').click();
}
async function preview(page,records){
  await notebook(page);await page.locator('#notebook-import').setInputFiles(pack(records));await page.locator('#notebook-import-preview').waitFor();
}
async function confirm(page){
  await page.locator('#notebook-import-confirm').click();await page.locator('#notebook-import-status').filter({hasText:/已添加/}).waitFor();
}
async function records(page){
  return page.evaluate(()=>new Promise((resolve,reject)=>{
    const open=indexedDB.open('finance-evidence-notebook-v1');
    open.onsuccess=()=>{const db=open.result,tx=db.transaction('excerpts'),req=tx.objectStore('excerpts').getAll();
      tx.oncomplete=()=>{db.close();resolve(req.result);};tx.onabort=()=>reject(tx.error);};
    open.onerror=()=>reject(open.error);
  }));
}
async function fresh(page){
  await page.goto(entry);await notebook(page);await page.locator('#notebook-count').waitFor();
}
async function pressure(){
  const profile=await fs.mkdtemp(path.join(dir,'only-qa-chrome-'));
  const launch=()=>chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,acceptDownloads:true,serviceWorkers:'block'});
  let ctx=await launch();
  try{
    const first=await ctx.newPage();await fresh(first);await preview(first,[seed]);await confirm(first);
    const before=await records(first);assert.equal(before.length,1);await ctx.close();
    ctx=await launch();const page=await ctx.newPage(),client=await ctx.newCDPSession(page),origin=new URL(entry).origin;
    const engine=(await client.send('Browser.getVersion')).product;
    await client.send('Storage.overrideQuotaForOrigin',{origin,quotaSize:512*1024});
    await fresh(page);
    const batch=Array.from({length:8},(_,i)=>({question:'合成样本 '+i,source:'演练',note:'唯一摘录 '+i,
      citations:[{page:i+1,quote:randomBytes(310000).toString('base64'),url:''}]}));
    const incoming=[{...seed,review:{...prior,comment:'旧备份中的备注'}},...batch];
    await preview(page,incoming);
    const quota=await client.send('Storage.getUsageAndQuota',{origin});assert.equal(quota.overrideActive,true);assert.equal(quota.quota,524288);
    await page.locator('#notebook-import-confirm').click();
    await page.locator('#notebook-import-status').filter({hasText:/存储空间/}).waitFor({timeout:45000});
    const fail=await page.locator('#notebook-import-status').innerText(),after=await records(page);
    assert.deepEqual(after,before);assert.equal(await page.locator('#notebook-import-confirm').isEnabled(),true);
    const other=await ctx.newPage();await fresh(other);assert.deepEqual(await records(other),before);
    await client.send('Storage.overrideQuotaForOrigin',{origin});
    await confirm(page);const restored=await records(other);
    assert.equal(restored.length,9);assert.deepEqual(restored.find(r=>r.note===seed.note),before[0]);
    for(const test of batch)assert.equal(hash(restored.find(r=>r.note===test.note).citations[0].quote),hash(test.citations[0].quote));
    await page.reload();assert.equal((await records(page)).length,9);
    return {engine,quota:quota.quota,usageBefore:quota.usage,batchBytes:pack(incoming).buffer.length,afterFailure:after.length,beforeDigest:hash(JSON.stringify(before)),afterFailureDigest:hash(JSON.stringify(after)),message:fail,afterRetry:restored.length,originalReview:restored[0].review.comment};
  }finally{await ctx.close();}
}
const sourceA='Synthetic private tail A\fInvestment holdings\nU.S. government securities $ 2,345 $ 1,234\nCorporate securities\fOther matters';
const sourceB=sourceA.replace('tail A','tail B');
async function clip(page,text){
  await page.locator('#report-file').setInputFiles({name:'同名报表.txt',mimeType:'text/plain',buffer:Buffer.from(text)});
  await page.locator('#report-question').fill('政府债券的持仓和账面金额是多少？');await page.locator('#report-ask').click();
  const citation=page.locator('.citation').filter({hasText:'2,345'});await citation.getByRole('button',{name:'摘录到待核对'}).click();
  await citation.getByRole('button',{name:/已摘录/}).waitFor();
}
async function rowFor(page,id){
  await notebook(page);
  if(await page.locator('#notebook-scope').isVisible())await page.locator('#notebook-scope').selectOption('');
  const row=page.locator('#notebook-items details[data-id="'+id+'"]');
  await row.waitFor();if(!await row.evaluate(n=>n.open))await row.locator('summary').click();return row;
}
async function review(page,id,comment){
  const row=await rowFor(page,id);await row.locator('[data-review]').click();await page.locator('#review-comment').fill(comment);
}
async function parallel(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const ctx=await browser.newContext({serviceWorkers:'block'}),one=await ctx.newPage(),two=await ctx.newPage();
    await fresh(one);await fresh(two);await clip(one,sourceA);
    const [known]=await records(one),legacy={...known};delete legacy.id;delete legacy.original;
    legacy.note=legacy.note.split('\n\n原件 SHA-256：')[0];legacy.review=prior;
    await one.getByRole('button',{name:/从底稿移除/}).click();
    await preview(one,[legacy]);await confirm(one);const [old]=await records(one);
    await clip(two,sourceB);const result=await records(one);
    if(mode==='baseline'){
      await preview(one,[{...result[0],review:prior},{...seed,note:'此次只想新加的摘录'}]);
      const summary=await one.locator('#notebook-import-summary').innerText(),remove=await rowFor(two,result[0].id);
      await remove.locator('..').getByRole('button',{name:/从底稿移除/}).click();
      await two.locator('#notebook-count').filter({hasText:'0 条摘录'}).waitFor();
      await confirm(one);const after=await records(one);
      return {engine:browser.version(),oldId:old.id,before:{fingerprint:old.original?.sha256||null,review:old.review?.comment},
        after:result.map(r=>({id:r.id,fingerprint:r.original?.sha256||null,review:r.review?.comment||null})),newFileSHA256:hash(sourceB),
        removalDuringPreview:{summary,after:after.length,removedEntryReappeared:after.some(r=>r.note===result[0].note)}};
    }
    assert.equal(result.length,2);assert.deepEqual(result.find(r=>r.id===old.id),old);
    const B=result.find(r=>r.original?.sha256===hash(sourceB));assert.equal(B.review,undefined);
    await clip(one,sourceA);assert.equal((await records(one)).length,3);
    const stale='第二窗口正在编辑，不得覆盖';
    await review(one,B.id,stale);
    await preview(two,[{...B,review:{...prior,comment:'备份中已经过期的结论'}},{...seed,note:'另存的摘录'}]);
    const third=await ctx.newPage();await fresh(third);await review(third,B.id,'真正写入的 B 版意见');await third.locator('#review-submit').click();
    await third.locator('#notebook-review').waitFor({state:'hidden'});await confirm(two);
    await one.locator('#review-submit').click();await one.locator('#review-feedback').filter({hasText:/另一窗口已更新/}).waitFor();
    assert.equal(await one.locator('#review-comment').inputValue(),stale);
    await one.locator('#review-cancel').click();const live=(await records(one)).find(r=>r.id===B.id);
    assert.equal(live.review.comment,'真正写入的 B 版意见');
    await review(one,B.id,'移除重新导入时，不得写入新条目');
    const removable=await rowFor(two,B.id);await removable.locator('..').getByRole('button',{name:/从底稿移除/}).click();
    await preview(two,[B]);await confirm(two);
    await one.locator('#review-submit').click();await one.locator('#review-feedback').filter({hasText:/已移除/}).waitFor();
    assert.equal(await one.locator('#review-comment').inputValue(),'移除重新导入时，不得写入新条目');
    const final=await records(one),returned=final.find(r=>r.original?.sha256===hash(sourceB));assert.notEqual(returned.id,B.id);assert.equal(returned.review,undefined);
    assert.equal(final.find(r=>r.id===old.id).review.comment,prior.comment);
    assert.ok(final.some(r=>r.original?.sha256===hash(sourceA)));
    await one.locator('#review-cancel').click();
    await preview(one,[returned,{...seed,note:'此次只想新加的摘录'}]);
    const remove=await rowFor(two,returned.id);await remove.locator('..').getByRole('button',{name:/从底稿移除/}).click();
    await two.locator('#notebook-status').filter({hasText:'已移除'}).waitFor();
    await confirm(one);
    const kept=await records(one);assert.ok(!kept.some(r=>r.note===returned.note));assert.ok(kept.some(r=>r.note==='此次只想新加的摘录'));
    // First shipped notebooks always carried question/source alongside note, but had no structured provenance.
    const plain={question:'旧问题',source:'旧资料.txt',note:'旧版仅保存这段文字。'};
    await preview(two,[plain]);await confirm(two);await two.locator('#notebook-format').selectOption('backup');
    const download=two.waitForEvent('download');await two.locator('#notebook-export').click();
    const exported=JSON.parse(await fs.readFile(await(await download).path(),'utf8'));
    assert.deepEqual(exported.entries,[plain]);
    return {engine:browser.version(),legacyPreserved:true,plainLegacyRoundTrip:true,sameSourceNameDistinctFingerprints:2,finalCount:(await records(one)).length,importRespectedConcurrentReview:true,removedAndReimportedHasDistinctId:true,staleDraftRetained:true,removedAfterPreviewRemainsRemoved:true};
  }finally{await browser.close();}
}
(async()=>{await fs.mkdir(dir,{recursive:true});const result={};
  if(mode==='quota')result.quota=await pressure();else result.consistency=await parallel();
  await fs.writeFile(path.join(dir,mode+'.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
