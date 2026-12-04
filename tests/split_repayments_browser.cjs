'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');

async function run() {
  const url=process.argv[2];if(!url)throw Error('Provide a splitagent.html URL.');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',acceptDownloads:true});
  const errors=[];
  ctx.on('page',p=>{p.setDefaultTimeout(9000);p.on('pageerror',err=>errors.push(err.message));});
  const ready=p=>p.waitForFunction(()=>document.querySelector('#parse')?.disabled===false);
  const openTab=async()=>{const page=await ctx.newPage();await page.goto(url+'?book=main');await ready(page);return page;};
  const snapshot=p=>p.evaluate(()=>SplitDevice.snapshot());
  const balances=async(p,unit)=>p.evaluate(async unit=>{
    const d=await SplitDevice.snapshot();
    const {balances,total,transfers}=SplitTools.summarize(d.entries,d.members,unit,d.repayments);
    return {balances,total,transfers};
  },unit);
  const post=async(p,which,amount)=>{
    await p.locator('#repayment-pair').selectOption({label:which});
    await p.locator('#repayment-amount').fill(amount);
    await p.locator('#repayment-form button').click();
    await p.locator('#repayment-status').getByText('已登记 AUD '+amount+' 的线下还款。',{exact:true}).waitFor();
  };
  try {
    const setup=await ctx.newPage();await setup.goto(new URL('studio/split-store.js',url).href);
    await setup.evaluate(()=>new Promise((resolve,reject)=>{
      const req=indexedDB.open('split-studio-v1',2);
      req.onupgradeneeded=()=>{
        const db=req.result,people=db.createObjectStore('members',{keyPath:'id',autoIncrement:true});
        for(const [i,name] of ['领队','摄影','司机'].entries())people.add({id:i+1,name,active:true,version:1});
        const ledger=db.createObjectStore('entries',{keyPath:'id'});db.createObjectStore('drafts');
        ledger.add({id:'dinner',amount:'90.00',description:'聚餐',currency:'AUD',payer:1,people:[1,2,3],split_mode:'equal',split_values:{},version:1});
        ledger.add({id:'toll',amount:'1.00',description:'过路费',currency:'USD',payer:1,people:[3],split_mode:'equal',split_values:{},version:1});
      };
      req.onsuccess=()=>{req.result.close();resolve();};req.onerror=()=>reject(req.error);
    }));await setup.close();
    const p=await openTab(),other=await openTab();
    assert.equal((await snapshot(p)).version,1);
    await p.locator('#open-repayments').click();await other.locator('#open-repayments').click();
    await p.locator('#repayment-amount').fill('30.001');await p.locator('#repayment-form button').click();
    assert.equal(await p.locator('#repayment-amount').evaluate(e=>e.validity.valid),false);
    await post(p,'摄影 → 领队','10.01');
    await other.locator('#review-repayment').waitFor();
    await other.locator('#review-repayment').click();
    assert.equal(await other.locator('#repayment-amount').inputValue(),'19.99');
    await post(other,'摄影 → 领队','19.99');
    await p.locator('#review-repayment').click();
    await post(p,'司机 → 领队','30.00');
    assert.equal(await p.locator('#repayment-form').isVisible(),false);
    assert.deepEqual((await balances(p,'AUD')).balances,{'1':0,'2':0,'3':0});
    assert.equal((await balances(p,'AUD')).total,9000);
    assert.deepEqual((await balances(p,'USD')).transfers,[{from:3,to:1,cents:100}]);
    await p.locator('#close-repayments').click();
    await p.locator('#open-statement').click();await p.locator('#statement-recipient').selectOption('2');
    const share=await p.locator('#statement-text').inputValue();
    assert.match(share,/你已付给 领队　AUD 10\.01/);assert.doesNotMatch(share,/司机|USD|过路费/);
    await p.locator('#close-statement').click();
    await p.reload();await ready(p);assert.equal((await snapshot(p)).repayments.length,3);
    await p.locator('#ledger').getByText('聚餐',{exact:true}).click();await p.locator('#ledger .edit-entry').click();
    await p.locator('#amount').fill('60.00');await p.locator('#confirm').click();
    await p.locator('#settlement').getByText(/领队 → 摄影 AUD 10.00/).waitFor();
    assert.deepEqual((await balances(p,'AUD')).balances,{'1':-2000,'2':1000,'3':1000});
    await p.locator('#open-repayments').click();
    p.once('dialog',d=>d.dismiss());await p.getByRole('button',{name:/撤销 摄影.*19.99/}).click();
    assert.equal((await snapshot(p)).repayments.filter(r=>r.voidedAt).length,0);
    p.once('dialog',d=>d.accept());await p.getByRole('button',{name:/撤销 摄影.*19.99/}).click();
    await p.locator('#repayment-history').getByText(/已撤销/).waitFor();
    assert.deepEqual((await balances(p,'AUD')).balances,{'1':-1,'2':-999,'3':1000});
    await p.locator('#close-repayments').click();
    const staleToken=await p.evaluate(async()=>{const d=await SplitDevice.snapshot();return SplitDevice.repaymentState(d.entries,d.repayments,'USD',d.members);});
    const duplicate=await Promise.allSettled([p,other].map((tab,i)=>tab.evaluate(({i,token})=>
      SplitDevice.recordRepayment('simultaneous-'+i,3,1,'USD',100,token),{i,token:staleToken})));
    assert.deepEqual(duplicate.map(x=>x.status).sort(),['fulfilled','rejected']);
    const success=duplicate.find(x=>x.status==='fulfilled').value;
    assert.equal((await p.evaluate(({id,token})=>SplitDevice.recordRepayment(id,3,1,'USD',100,token),{id:success.id,token:staleToken})).id,success.id);
    assert.equal((await balances(p,'USD')).transfers.length,0);
    await p.reload();await ready(p);await p.locator('#open-backup').click();
    const pending=p.waitForEvent('download');await p.locator('#save-backup').click();
    const bytes=await fs.readFile(await (await pending).path()), data=JSON.parse(bytes);
    assert.equal(data.version,2);assert.equal(data.repayments.length,4);assert.equal(data.repayments.filter(v=>v.voidedAt).length,1);
    const invalid=await p.evaluate(data=>{
      return [['cents',0],['cents',1.5],['currency','EUR'],['from',999],['id',data.repayments[1].id],['created','invalid']].map(([field,value])=>{
        const bad=structuredClone(data);bad.repayments[0][field]=value;
        try {SplitBackup.inspect(bad);return false;}catch{return true;}
      });
    },data);
    assert.ok(invalid.every(Boolean));
    await p.locator('#backup-file').setInputFiles({name:'v2.json',mimeType:'application/json',buffer:bytes});
    await p.locator('#backup-counts').getByText(/4 条还款记录/).waitFor();
    await p.locator('#import-activity-name').fill('恢复后的活动');await p.locator('#import-activity button').click();
    await p.locator('#wallet-title').getByText('恢复后的活动').waitFor();await ready(p);
    assert.deepEqual((await snapshot(p)).repayments,data.repayments);
    await p.evaluate(async()=>{const d=await SplitDevice.snapshot();await SplitDevice.voidRepayment(d.repayments.find(x=>x.currency==='USD').id);});
    assert.equal((await balances(p,'USD')).transfers.length,1);assert.equal((await balances(other,'USD')).transfers.length,0);
    if(process.env.SPLIT_REPAYMENTS_SCREENSHOT) {
      await p.reload();await ready(p);await p.locator('#open-repayments').click();
      await p.screenshot({path:process.env.SPLIT_REPAYMENTS_SCREENSHOT});
    }
    if(process.argv[3]) {
      const web=await browser.newContext({serviceWorkers:'block'}), service=await web.newPage();
      await service.goto(process.argv[3]);await ready(service);
      await service.evaluate(async()=>{
        const a=await Studio.api('members',{name:'甲方'}),b=await Studio.api('members',{name:'乙方'});
        await Studio.api('entries',{id:crypto.randomUUID(),data:{description:'服务版用例',amount:'8.00',currency:'AUD',
          payer:a.id,people:[a.id,b.id],split_mode:'equal',split_values:{}}});
      });
      await service.reload();await ready(service);
      await service.locator('#settlement').getByText(/乙方 → 甲方 AUD 4.00/).waitFor();
      assert.equal(await service.locator('#open-repayments').isVisible(),false);
      assert.equal(await service.locator('#service-settlement-hint').isVisible(),true);
      assert.equal(await service.evaluate(async()=>(await indexedDB.databases()).length),0);
      await web.close();console.log('PASS live FastAPI session keeps its own ledger, shows settlement advice and offers device-only recording disclosure.');
    }
    assert.deepEqual(errors,[]);
    console.log('PASS v2 IndexedDB migration, two partial payments, three-person net, currency isolation, input precision, private group member statement, cross-tab stale intent and idempotent retry, expense edit reverses balances, cancel and undo, persisted v2 backup round-trip and activity isolation.');
  } finally {await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
