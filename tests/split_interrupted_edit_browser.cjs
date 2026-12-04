'use strict';
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const raw='晚餐垫付：尚未整理的输入，留到回来核对';
const ticket='LUNCH RECEIPT\nNOODLES  10.00\nTEA  2.00\nTOTAL AUD 12.00';
const ready=p=>p.waitForFunction(()=>document.querySelector('#parse') && !document.querySelector('#parse').disabled);
const restoreReload=async p=>{await p.reload();await ready(p);};
async function run(){
  const url=process.argv[2];
  const before=process.env.SPLIT_INTERRUPTION_BASELINE==='1';
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'split-interruption-'));
  const args={headless:true,executablePath:process.env.CHROME_BIN,serviceWorkers:'block',viewport:{width:390,height:844}};
  const launch=()=>chromium.launchPersistentContext(tmp,args);
  const record={};
  let ctx=await launch();
  try{
    let p=await ctx.newPage();
    await p.addInitScript(()=>{
      function record(e){const log=JSON.parse(sessionStorage.getItem('qa-page-lifecycle')||'[]');
        log.push({event:e.type,trusted:e.isTrusted,persisted:e.persisted===true});sessionStorage.setItem('qa-page-lifecycle',JSON.stringify(log));}
      for(const name of ['pagehide','pageshow'])window.addEventListener(name,record);
      for(const name of ['freeze','resume','visibilitychange'])document.addEventListener(name,record);
    });
    await p.goto(url);await ready(p);
    await p.evaluate(async()=>{await SplitDevice.saveMember(null,{name:'同行甲'});await SplitDevice.saveMember(null,{name:'同行乙'});});
    await restoreReload(p);
    await p.evaluate(()=>{
      window.phase=[];
      for(const evt of ['freeze','resume','visibilitychange'])document.addEventListener(evt,()=>window.phase.push(evt+':'+document.visibilityState));
    });
    await p.locator('#expense-text').fill(raw);
    const other=await ctx.newPage();await other.goto(p.url());await ready(other);await other.bringToFront();
    assert.equal(await other.locator('#expense-text').inputValue(),'');
    const cdp=await ctx.newCDPSession(p);await cdp.send('Page.setWebLifecycleState',{state:'frozen'});await cdp.send('Page.setWebLifecycleState',{state:'active'});
    await p.bringToFront();record.lifecycle=await p.evaluate(()=>window.phase);
    assert.equal(await p.locator('#expense-text').inputValue(),raw);
    await restoreReload(p);
    record.typedAfterReload=await p.locator('#expense-text').inputValue();
    if(before)assert.equal(record.typedAfterReload,'');else assert.equal(record.typedAfterReload,raw);
    await p.locator('#expense-text').fill(raw);
    await p.goto(new URL('studio/split-tools.js',url).href);await p.goBack();await ready(p);
    record.navigation=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('qa-page-lifecycle')));
    assert.ok(record.navigation.some(e=>e.event==='pagehide'&&e.trusted));
    assert.ok(record.navigation.some(e=>e.event==='pageshow'&&e.trusted));
    if(!before)assert.equal(await p.locator('#expense-text').inputValue(),raw);
    await p.locator('#expense-text').fill('');
    await p.locator('#open-receipt').click();await p.locator('#receipt-text').fill(ticket);
    await p.locator('#receipt-item-list li').first().waitFor();
    await p.locator('#use-receipt-items').uncheck();
    await restoreReload(p);
    record.unappliedReceiptAfterReload=await p.locator('#receipt-dialog').evaluate(e=>e.open);
    if(before){assert.equal(record.unappliedReceiptAfterReload,false);await p.locator('#open-receipt').click();}
    else {assert.equal(record.unappliedReceiptAfterReload,true);assert.equal(await p.locator('#use-receipt-items').isChecked(),false);}
    record.unappliedText=await p.locator('#receipt-text').inputValue();
    assert.equal(record.unappliedText,before?'':ticket);
    await p.keyboard.press('Escape');await restoreReload(p);
    assert.equal(await p.locator('#receipt-dialog').evaluate(e=>e.open),false);
    await p.locator('#open-receipt').click();assert.equal(await p.locator('#receipt-text').inputValue(),'');
    await p.locator('#receipt-image').setInputFiles(path.join(__dirname,'../docs/studio/itemized-receipt-example.png'));
    await p.waitForFunction(()=>document.querySelector('#cancel-receipt-scan').hidden && !!document.querySelector('#receipt-text').value.trim(),null,{timeout:70000});
    const recognized=await p.locator('#receipt-text').inputValue();
    await restoreReload(p);
    record.photoAfterReload=await p.locator('#receipt-dialog').evaluate(e=>e.open);
    assert.equal(record.photoAfterReload,!before);
    if(!before){
      await p.waitForFunction(()=>document.querySelector('#receipt-preview').naturalWidth>0);
      assert.match(await p.locator('#receipt-preview').getAttribute('src'),/^data:image\/jpeg;base64,/);
      assert.equal(await p.locator('#receipt-text').inputValue(),recognized);
      assert.equal(await p.evaluate(async()=>(await SplitDevice.getDraft()).draft),null);
      await other.reload();await ready(other);assert.equal(await other.locator('#receipt-dialog').evaluate(e=>e.open),false);
      const original=p.url();const isolated=await p.evaluate(async()=>{
        const b=await SplitActivities.save('独立活动');const u=new URL(location.href);u.searchParams.set('book',b.id);return u.href;
      });
      await p.goto(isolated);await ready(p);assert.equal(await p.locator('#receipt-dialog').evaluate(e=>e.open),false);
      assert.equal(await p.locator('#expense-text').inputValue(),'');
      await p.goto(original);await ready(p);assert.equal(await p.locator('#receipt-text').inputValue(),recognized);
      record.isolation='unsubmitted receipt visible only in originating tab and activity';
      await p.locator('#close-receipt').click();
      assert.equal(await p.evaluate(()=>sessionStorage.getItem('split-studio-draft-v1-device-receipt')),null);
    }
    await p.locator('#open-receipt').click();
    await p.locator('#receipt-text').fill(ticket);await p.locator('#use-receipt-items').check();
    await p.locator('#receipt-to-draft').click();await p.locator('#payer').selectOption('1');
    const lines=p.locator('#item-rows .item-row');assert.equal(await lines.count(),2);
    await lines.nth(0).locator('input[type=checkbox]').first().check();
    await lines.nth(1).locator('input[type=checkbox]').last().check();
    await lines.nth(0).locator('.item-description').fill('临时修改的面');
    await restoreReload(p);
    assert.equal(await lines.nth(0).locator('.item-description').inputValue(),'临时修改的面');
    assert.equal(await lines.nth(1).locator('input[type=checkbox]').last().isChecked(),true);
    assert.equal(await p.evaluate(async()=>(await SplitDevice.snapshot()).saved.draft),null);
    assert.equal(await p.evaluate(async()=>(await SplitDevice.snapshot()).entries.length),0);
    record.itemDraftReload='2 item allocations intact, neither saved nor posted';
    const next='下一笔尚未整理的车费';await p.locator('#expense-text').fill(next);await restoreReload(p);
    record.concurrentCompose=await p.locator('#expense-text').inputValue();assert.equal(record.concurrentCompose,before?'':next);
    await p.locator('#expense-text').fill('');await p.locator('#save-draft').click();await p.locator('#saved-strip').waitFor();
    await other.reload();await ready(other);await other.locator('#restore-draft').click();await other.locator('#description').fill('另一标签已保存');
    await other.locator('#save-draft').click();await other.locator('#saved-title').getByText('另一标签已保存').waitFor();
    await p.locator('#description').fill('本标签尚未保存');await p.locator('#save-draft').click();
    await p.locator('#split-status').getByText(/其他窗口|新的改动/).waitFor();
    assert.equal(await p.locator('#description').inputValue(),'本标签尚未保存');
    assert.equal(await p.evaluate(async()=>(await SplitDevice.getDraft()).draft.data.description),'另一标签已保存');
    record.conflict='concurrent durable draft preserved; local edit still available';
    await p.locator('#discard').click();await restoreReload(p);assert.equal(await p.locator('#draft').isVisible(),false);
    await p.locator('#restore-draft').click();await p.locator('#expense-text').fill('另外一笔尚待核对');
    await p.locator('#confirm').click();
    await p.locator('#ledger').getByText('另一标签已保存',{exact:true}).waitFor();
    record.newTextAfterCommit=await p.locator('#expense-text').inputValue();
    assert.equal(record.newTextAfterCommit,before?'':'另外一笔尚待核对');await p.locator('#expense-text').fill('');
    await p.locator('#manual').click();await p.locator('#description').fill('明确保存，下次继续');
    await p.locator('#save-draft').click();await p.locator('#saved-title').getByText('明确保存，下次继续').waitFor();
    await p.locator('#description').fill('已关闭标签的专属修改');await p.locator('#expense-text').fill('未保存的新文字');
    await other.close();await p.close();p=await ctx.newPage();await p.goto(url);await ready(p);
    assert.equal(await p.locator('#expense-text').inputValue(),'');assert.equal(await p.locator('#draft').isVisible(),false);
    assert.equal(await p.locator('#saved-title').innerText(),'明确保存，下次继续');
    await p.locator('#ledger').getByText('另一标签已保存',{exact:true}).waitFor();
    await ctx.close();ctx=await launch();p=await ctx.newPage();await p.goto(url);await ready(p);
    const stored=await p.evaluate(async()=>{const s=await SplitDevice.snapshot();return [s.entries.length,s.entries[0].amount,s.saved.draft.data.description];});
    assert.deepEqual(stored,[1,'12.00','明确保存，下次继续']);record.reopen=stored;
    console.log(JSON.stringify(record,null,2));if(process.env.SPLIT_INTERRUPTION_LOG)await fs.writeFile(process.env.SPLIT_INTERRUPTION_LOG,JSON.stringify(record,null,2));
  }finally{await ctx.close();if(path.dirname(tmp)===os.tmpdir()&&path.basename(tmp).startsWith('split-interruption-'))await fs.rm(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:120});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
