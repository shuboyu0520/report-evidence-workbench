'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');
const baseline=process.env.SPLIT_DATE_BASELINE==='1';
async function createBlank(p) {
  await p.locator('#add-first-member').click();
  for(const name of ['同行人一','同行人二']){
    await p.locator('#member-name').fill(name);await p.locator('#add-member').click();await p.locator('#member-list').getByText(name,{exact:true}).waitFor();
  }
  await p.locator('#close-members').click();await p.locator('#manual').click();
  await p.locator('#description').fill('补记的一月午餐');await p.locator('#amount').fill('24.68');
  await p.locator('#payer').selectOption({label:'同行人一'});await p.locator('#participants').getByRole('button',{name:'选全组'}).click();
  await p.locator('#split-mode').selectOption('equal');
}
async function state(p,service){return p.evaluate(async service=>service?await Studio.api('entries?include_voided=true'):(await SplitDevice.snapshot()).entries,service);}
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
  try{
    const log={};
    for(const [name,url] of [['device',process.argv[2]],['service',process.argv[3]]]){
      const service=name==='service',ctx=await browser.newContext({viewport:{width:390,height:840}}),p=await ctx.newPage();
      const cdp=await ctx.newCDPSession(p);await cdp.send('Emulation.setTimezoneOverride',{timezoneId:'Pacific/Honolulu'});
      await p.goto(url);await createBlank(p);
      const date=p.locator('#expense-date'),hasDate=await date.count()>0;
      if(baseline){
        assert.equal(hasDate,false);
        await p.locator('#confirm').click();await p.locator('#ledger').getByText('补记的一月午餐',{exact:true}).waitFor();
        const [entry]=await state(p,service);
        log[name]={hasDateField:hasDate,created:entry.created,storedExpenseDate:entry.expense_date||null,row:await p.locator('#ledger > details > summary').innerText()};
        await ctx.close();continue;
      }
      assert.ok(hasDate);assert.equal(await date.inputValue(),'');assert.equal(await date.evaluate(e=>e.required),false);
      await p.locator('#expense-date-fields summary').click();await date.fill('2024-02-29');
      await p.locator('#save-draft').click();await p.locator('#saved-strip').waitFor();
      const saved=await p.evaluate(async service=>service?(await Studio.api('draft')).draft:(await SplitDevice.snapshot()).saved.draft,service);
      assert.equal(saved.data.expense_date,'2024-02-29');
      if(!service){
        const snapshot=await p.evaluate(async()=>{const b=await SplitDevice.snapshot();SplitBackup.inspect(b);return b;});
        assert.equal(snapshot.version,4);
        await p.locator('#open-backup').click();const pending=p.waitForEvent('download');await p.locator('#save-backup').click();
        const draftBytes=await fs.readFile(await (await pending).path());await p.locator('#close-backup').click();
        const fresh=await browser.newPage({timezoneId:'Europe/Paris'});await fresh.goto(url);
        await fresh.locator('#add-first-member').waitFor();await fresh.locator('#open-backup').click();
        await fresh.locator('#backup-file').setInputFiles({name:'draft-v4.json',mimeType:'application/json',buffer:draftBytes});
        await fresh.locator('#restore-backup').click();await fresh.locator('#backup-message').getByText(/已恢复/).waitFor();
        await fresh.locator('#close-backup').click();await fresh.locator('#restore-draft').click();
        assert.equal(await fresh.locator('#expense-date').inputValue(),'2024-02-29');assert.equal((await state(fresh,false)).length,0);await fresh.close();
      }
      await p.reload();await p.locator('#restore-draft').click();assert.equal(await date.inputValue(),'2024-02-29');
      await p.locator('#confirm').click();await p.locator('#ledger').getByText('补记的一月午餐',{exact:true}).waitFor();
      const [initial]=await state(p,service);assert.equal(initial.expense_date,'2024-02-29');
      const total=await p.locator('#total').innerText(),balance=await p.locator('#settlement').innerText();
      await cdp.send('Emulation.setTimezoneOverride',{timezoneId:'Pacific/Kiritimati'});
      await p.reload();await p.locator('#ledger > details > summary').click();
      assert.match(await p.locator('#ledger').innerText(),/消费 2024-02-29/);
      const postedDay=await p.evaluate(ts=>new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ts)),initial.created);
      assert.ok((await p.locator('#ledger').innerText()).includes('入账 '+postedDay));
      await p.locator('#open-statement').click();await p.locator('#statement-details').check();
      assert.match(await p.locator('#statement-text').inputValue(),/消费 2024-02-29/);
      await p.locator('#statement-recipient').selectOption(String(initial.payer));
      assert.match(await p.locator('#statement-text').inputValue(),/消费 2024-02-29/);
      const download=p.waitForEvent('download');await p.locator('#download-statement').click();
      const txt=await fs.readFile(await (await download).path(),'utf8');assert.match(txt,/消费 2024-02-29/);
      await p.locator('#close-statement').click();
      const invalid=await p.evaluate(async({service,original})=>{
        const data={description:original.description,currency:original.currency,amount:original.amount,payer:original.payer,people:original.people};
        const checks=[];
        for(const date of ['2023-02-29','2024-04-31','0000-01-01','2024-02-29T00:00:00Z','20240229',1710000000000,'']){
          const id=crypto.randomUUID(),d={...data,expense_date:date};
          const fail=await (service?Studio.api('entries',{id,data:d}):SplitDevice.saveEntry(id,d)).then(()=>false,()=>true);checks.push(fail);
        }
        const changed={...data,description:'旧客户端补充备注'};
        const edit=(d,v)=>service?Studio.api('entries/'+original.id,{data:d,version:v},'PUT'):SplitDevice.saveEntry(original.id,d,v);
        const old=await edit(changed,original.version);
        const restore=await edit({...data,expense_date:original.expense_date},old.version);
        const duplicate=await (service?Studio.api('entries',{id:original.id,data:{...data,expense_date:'2024-03-01'}}):SplitDevice.saveEntry(original.id,{...data,expense_date:'2024-03-01'})).then(()=>false,()=>true);
        return {checks,old:old.expense_date,created:restore.created,duplicate};
      },{service,original:initial});
      assert.ok(invalid.checks.every(Boolean));assert.equal(invalid.old,'2024-02-29');assert.equal(invalid.created,initial.created);assert.ok(invalid.duplicate);
      await p.reload();await p.locator('#ledger > details > summary').click();await p.locator('#ledger .edit-entry').click();
      await date.fill('2026-01-08');await p.locator('#confirm').click();await p.locator('#ledger').getByText(/消费 2026-01-08/).waitFor();
      assert.equal((await state(p,service))[0].created,initial.created);assert.equal(await p.locator('#total').innerText(),total);assert.equal(await p.locator('#settlement').innerText(),balance);
      await p.evaluate(async({service,entry})=>{
        for(let i=0;i<11;i++){
          const data={description:'补录的其他开支 '+i,amount:'1.00',currency:'AUD',payer:entry.payer,people:[entry.payer],split_mode:'equal',split_values:{}};
          const id=crypto.randomUUID();
          if(service)await Studio.api('entries',{id,data});else await SplitDevice.saveEntry(id,data);
        }
      },{service,entry:initial});
      await p.reload();await p.locator('#ledger-search').fill('2026-01-08');assert.equal(await p.locator('#ledger > details').count(),1);
      assert.match(await p.locator('#ledger').innerText(),/补记的一月午餐/);assert.match(await p.locator('#total').innerText(),/35\.68/);
      await p.locator('#ledger > details > summary').click();await p.locator('#ledger .edit-entry').click();await date.fill('');
      await p.locator('#save-draft').click();await p.locator('#saved-strip').waitFor();
      if(!service){
        await p.locator('#open-backup').click();const pending=p.waitForEvent('download');await p.locator('#save-backup').click();
        const bytes=await fs.readFile(await (await pending).path()),cleared=JSON.parse(bytes);await p.locator('#close-backup').click();
        assert.equal(cleared.version,4);assert.equal(cleared.saved.draft.data.expense_date,undefined);
        assert.deepEqual(Object.keys(cleared.saved.draft.original).sort(),['payer','people']);
        assert.equal(cleared.entries.find(e=>e.id===initial.id).expense_date,'2026-01-08');
        const fresh=await browser.newPage();await fresh.goto(url);await fresh.locator('#add-first-member').waitFor();
        await fresh.locator('#open-backup').click();await fresh.locator('#backup-file').setInputFiles({name:'clear-date-v4.json',mimeType:'application/json',buffer:bytes});
        await fresh.locator('#restore-backup').click();await fresh.locator('#backup-message').getByText(/已恢复/).waitFor();
        await fresh.locator('#close-backup').click();await fresh.locator('#restore-draft').click();assert.equal(await fresh.locator('#expense-date').inputValue(),'');
        assert.equal((await state(fresh,false)).find(e=>e.id===initial.id).expense_date,'2026-01-08');
        await fresh.locator('#confirm').click();await fresh.locator('#split-status').getByText(/已更新账单/).waitFor();
        const edited=(await state(fresh,false)).find(e=>e.id===initial.id);assert.equal(edited.expense_date,undefined);assert.equal(edited.created,initial.created);await fresh.close();
      } else {
        await p.reload();await p.locator('#restore-draft').click();assert.equal(await date.inputValue(),'');
        assert.equal((await state(p,true)).find(e=>e.id===initial.id).expense_date,'2026-01-08');
        await p.locator('#ledger-search').fill('2026-01-08');
      }
      await p.locator('#confirm').click();await p.locator('#ledger').getByText(/没有匹配/).waitFor();assert.equal((await state(p,service)).find(e=>e.id===initial.id).expense_date,undefined);
      await p.locator('#clear-ledger-search').click();await p.locator('#ledger').getByText('补记的一月午餐',{exact:true}).click();await p.locator('#ledger .edit-entry:visible').click();
      await p.locator('#expense-date-fields summary').click();await date.fill('2024-02-29');await p.locator('#confirm').click();await p.locator('#ledger').getByText(/消费 2024-02-29/).waitFor();
      const reread=await state(p,service);assert.equal(reread.find(e=>e.id===initial.id).expense_date,'2024-02-29');
      const info={created:initial.created,expenseDate:reread.find(e=>e.id===initial.id).expense_date,amount:total,timezoneBirth:'Pacific/Honolulu',timezoneAfter:'Pacific/Kiritimati',invalidRejected:invalid.checks.length,queryTotal:'AUD 35.68',balance:balance};
      await p.locator('#open-receipt').click();await p.locator('#receipt-text').fill('Cafe\nDate 2020-01-01\nTOTAL AUD 7.00');
      await p.locator('#receipt-to-draft').click();assert.equal(await date.inputValue(),'');
      await p.locator('#discard').click();
      if(!service){
        info.olderClient=await p.evaluate(()=>new Promise(resolve=>{
          const req=indexedDB.open('split-studio-v1',4);req.onerror=()=>resolve(req.error.name);req.onsuccess=()=>{req.result.close();resolve('opened');};
        }));assert.equal(info.olderClient,'VersionError');
        await p.locator('#open-backup').click();const event=p.waitForEvent('download');await p.locator('#save-backup').click();
        const bytes=await fs.readFile(await (await event).path()),data=JSON.parse(bytes);
        assert.equal(data.version,4);assert.equal(data.entries.find(e=>e.id===initial.id).expense_date,'2024-02-29');
        const altered=structuredClone(data);altered.entries.find(e=>e.id===initial.id).expense_date='2023-02-29';
        await p.locator('#backup-file').setInputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(altered))});
        await p.locator('#backup-message').getByText(/消费日期无效/).waitFor();
        await p.locator('#backup-file').setInputFiles({name:'travel-v4.json',mimeType:'application/json',buffer:bytes});
        await p.locator('#import-activity-name').fill('带消费日的活动');await p.locator('#import-activity button').click();
        await p.locator('#wallet-title').getByText('带消费日的活动').waitFor();
        assert.equal((await state(p,false)).find(e=>e.id===initial.id).created,initial.created);assert.equal((await state(p,false)).find(e=>e.id===initial.id).expense_date,'2024-02-29');
        const oldResults=[];
        for(const version of [1,2,3]){
          const old=structuredClone(data);old.version=version;
          for(const e of old.entries)delete e.expense_date;
          if(version===1){delete old.repayments;delete old.entries.find(e=>e.description==='补录的其他开支 0').created;}
          if(version===2)old.repayments=[{id:'legacy-paid',from:initial.people[1],to:initial.payer,currency:'AUD',cents:100,created:initial.created}];
          if(version===3){const e=old.entries.find(e=>e.id===initial.id);e.statusHistory=[{action:'void',version:e.version+1,at:initial.created}];e.version++;}
          await p.locator('#open-backup').click();await p.locator('#backup-file').setInputFiles({name:'old-v'+version+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(old))});
          await p.locator('#import-activity-name').fill('兼容恢复 '+version);await p.locator('#import-activity button').click();
          await p.locator('#wallet-title').getByText('兼容恢复 '+version).waitFor();
          const loaded=await p.evaluate(()=>SplitDevice.snapshot());const e=loaded.entries.find(e=>e.id===initial.id);
          assert.equal(e.expense_date,undefined);assert.equal(e.created,initial.created);assert.equal(loaded.version,version);
          if(version===2)assert.equal(loaded.repayments[0].cents,100);if(version===3)assert.equal(e.statusHistory[0].action,'void');
          if(version===1){
            const legacy=loaded.entries.find(e=>e.description==='补录的其他开支 0');
            const edit=await p.evaluate(async entry=>SplitDevice.saveEntry(entry.id,{...entry,expense_date:'2024-02-29'},entry.version),legacy);
            assert.equal(edit.created,undefined);assert.equal(edit.expense_date,'2024-02-29');
          }
          oldResults.push(loaded.version);
        }
        info.oldRestored=oldResults;
      }
      log[name]=info;
      await ctx.close();
    }
    console.log(JSON.stringify(log,null,2));if(process.env.SPLIT_DATE_LOG)await fs.writeFile(process.env.SPLIT_DATE_LOG,JSON.stringify(log,null,2));
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
