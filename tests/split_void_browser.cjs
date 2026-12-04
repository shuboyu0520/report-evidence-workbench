'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');

async function enterExpense(p) {
  const get=id=>p.locator('#'+id);
  await get('add-first-member').click();
  for(const name of ['组织者','参与者']) {
    await get('member-name').fill(name);await get('add-member').click();
    await get('member-list').getByText(name,{exact:true}).waitFor();
  }
  await get('close-members').click();await get('manual').click();
  await get('description').fill('误记的车票');await get('amount').fill('20.00');
  await get('payer').selectOption({label:'组织者'});await get('participants').getByRole('button',{name:'选全组'}).click();
  await get('split-mode').selectOption('equal');await get('confirm').click();
  await get('ledger').getByText('误记的车票',{exact:true}).click();
}
async function main(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  try{
    const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',acceptDownloads:true});
    const p=await ctx.newPage();p.setDefaultTimeout(7000);await p.goto(process.argv[2]);await enterExpense(p);
    const actions=await p.locator('#ledger button').allTextContents();
    assert.ok(actions.includes('作废费用'),'Existing posted expense actions: '+JSON.stringify(actions));
    p.once('dialog',d=>d.dismiss());await p.getByRole('button',{name:'作废费用'}).click();
    assert.ok(await p.locator('#ledger .edit-entry').isVisible());
    const original=await p.evaluate(async()=>{
      const current=(await SplitDevice.snapshot()).entries[0];
      const next=await SplitDevice.saveEntry(current.id,{...current,currency:'CNY',amount:'40.00',
        fx:{currency:'AUD',rate:'0.50',source:'manual',date:null},
        receipt:{source:'仅留原票凭证',amount:'40.00',currency:'CNY',image:document.createElement('canvas').toDataURL('image/jpeg')}},current.version);
      await SplitDevice.saveEntry('other-usd',{description:'另笔美元车费',amount:'2.00',currency:'USD',payer:1,people:[2],split_mode:'equal',split_values:{}});
      return next;
    });
    await p.reload();await p.locator('#open-repayments').click();await p.locator('#repayment-amount').fill('4.00');
    await p.locator('#repayment-form button').click();await p.locator('#repayment-status').getByText(/已登记 AUD 4.00/).waitFor();
    await p.locator('#close-repayments').click();
    const stale=await ctx.newPage();await stale.goto(p.url());await stale.locator('#ledger').getByText('误记的车票',{exact:true}).click();
    await stale.locator('#ledger .edit-entry').click();await stale.locator('#description').fill('仍在编辑的草稿');
    await stale.locator('#save-draft').click();await stale.locator('#saved-strip').waitFor();
    await p.locator('#ledger').getByText('误记的车票',{exact:true}).click();
    p.once('dialog',d=>d.accept());await p.getByRole('button',{name:'作废费用'}).click();
    await p.locator('#settlement').getByText(/组织者 → 参与者 AUD 4.00/).waitFor();
    assert.match(await p.locator('#total').innerText(),/AUD\s*0\.00/);assert.equal(await p.locator('#entry-count').innerText(),'0 笔支出');
    await p.locator('#currency-view').selectOption('USD');assert.match(await p.locator('#total').innerText(),/2\.00/);
    await p.locator('#currency-view').selectOption('AUD');
    await stale.locator('#confirm').click();await stale.locator('#split-status').getByText(/作废/).waitFor();
    assert.equal(await stale.locator('#description').inputValue(),'仍在编辑的草稿');
    const reversal=await p.evaluate(async original=>{
      const again=await SplitDevice.setExpenseStatus(original.id,original.version,'void');
      const oldVersion=await new Promise(resolve=>{
        const req=indexedDB.open('split-studio-v1',3);req.onerror=()=>resolve(req.error.name);
        req.onsuccess=()=>{req.result.close();resolve('unexpected success');};
      });
      return {again,oldVersion};
    },original);
    assert.equal(reversal.oldVersion,'VersionError');assert.equal(reversal.again.statusHistory.length,1);
    assert.deepEqual(reversal.again.receipt,original.receipt);
    await p.locator('#open-statement').click();await p.locator('#statement-details').check();
    assert.doesNotMatch(await p.locator('#statement-text').inputValue(),/误记|仅留原票/);
    await p.locator('#statement-recipient').selectOption('2');
    assert.doesNotMatch(await p.locator('#statement-text').inputValue(),/误记|仅留原票/);
    assert.match(await p.locator('#statement-text').inputValue(),/应收 AUD 4.00/);await p.locator('#close-statement').click();
    await p.locator('#open-backup').click();
    const download=p.waitForEvent('download');await p.locator('#save-backup').click();const bytes=await fs.readFile(await (await download).path());
    const backup=JSON.parse(bytes);assert.equal(backup.version,3);assert.equal(backup.saved.draft.data.description,'仍在编辑的草稿');
    assert.equal(backup.repayments.length,1);
    const bad=structuredClone(backup);bad.entries.find(e=>e.statusHistory).statusHistory[0].action='restore';
    await p.locator('#backup-file').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(bad))});
    await p.locator('#backup-message').getByText(/顺序/).waitFor();
    await p.locator('#backup-file').setInputFiles({name:'v3.json',mimeType:'application/json',buffer:bytes});
    await p.locator('#backup-counts').getByText(/1 笔有效费用 · 1 笔已作废/).waitFor();
    await p.locator('#import-activity-name').fill('另一个活动');await p.locator('#import-activity button').click();
    await p.locator('#wallet-title').getByText('另一个活动').waitFor();
    await p.locator('#voided-summary').click();await p.locator('#voided-list > details > summary').click();
    p.once('dialog',d=>d.accept());await p.getByRole('button',{name:'恢复费用'}).click();
    await p.locator('#settlement').getByText(/参与者 → 组织者 AUD 6.00/).waitFor();
    await p.reload();await p.locator('#ledger').getByText('误记的车票',{exact:true}).click();
    const history=await p.evaluate(async id=>{
      const b=await SplitDevice.snapshot(),row=b.entries.find(e=>e.id===id);
      const previous=await SplitDevice.setExpenseStatus(id,row.version-1,'restore');
      const rejected=await SplitDevice.setExpenseStatus(id,2,'void').then(()=>false,()=>true);
      return {row,rejected,previous,saved:b.saved.draft.data.description};
    },original.id);
    assert.equal(history.row.statusHistory.length,2);assert.equal(history.previous.version,history.row.version);assert.ok(history.rejected);
    assert.deepEqual(history.row.receipt,original.receipt);assert.equal(history.saved,'仍在编辑的草稿');
    assert.equal(await stale.evaluate(async id=>SplitTools.isVoided((await SplitDevice.snapshot()).entries.find(e=>e.id===id)),original.id),true);
    if(process.argv[3]){
      const web=await browser.newContext(),service=await web.newPage();await service.goto(process.argv[3]);
      await enterExpense(service);
      const initial=await service.evaluate(async()=>(await Studio.api('entries'))[0]);
      service.once('dialog',d=>d.accept());await service.getByRole('button',{name:'作废费用'}).click();
      await service.locator('#voided-summary').waitFor();assert.match(await service.locator('#total').innerText(),/0\.00/);
      const checks=await service.evaluate(async e=>{
        const body={version:e.version,data:{description:'并发旧编辑',currency:e.currency,amount:e.amount,payer:e.payer,people:e.people}};
        const route='entries/'+e.id;
        const replay=await Studio.api(route+'/status',{version:e.version,action:'void'},'PUT');
        return {old:await Studio.api('entries'),all:await Studio.api('entries?include_voided=true'),replay,
          stale:await Studio.api(route,body,'PUT').then(()=>false,()=>true),
          resubmit:await Studio.api('entries',{id:e.id,data:body.data}).then(()=>false,()=>true)};
      },initial);
      assert.deepEqual(checks.old,[]);assert.equal(checks.all.length,1);assert.equal(checks.replay.statusHistory.length,1);
      assert.ok(checks.stale&&checks.resubmit);
      await service.locator('#voided-list > details > summary').click();
      service.once('dialog',d=>d.accept());await service.getByRole('button',{name:'恢复费用'}).click();
      await service.locator('#settlement').getByText(/参与者 → 组织者 AUD 10.00/).waitFor();
      assert.equal((await service.evaluate(()=>Studio.api('entries')))[0].statusHistory.length,2);
      await web.close();
    }
    console.log('PASS real ledger cancellation and restoration, refunds/currencies, stale edit and retry, v3 backup and archived members/receipt/draft preservation, group and personal statement exclusion, isolation and old-version write protection.'+(process.argv[3]?' Live FastAPI exercised.':''));
    await ctx.close();
  } finally {await browser.close();}
}
main().catch(err=>{console.error(err);process.exitCode=1;});
