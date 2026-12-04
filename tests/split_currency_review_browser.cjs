'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');
const textSamples=[
 ['cny','120人民币'],['aud','AUD 120'],['usd','USD 120'],['yuan','120元'],['yen','¥120'],['dollar','$120'],
 ['jpy','JPY 120'],['jpy-symbol','JPY ¥120'],['jpy-zh','120日元'],['eur','EUR 120'],['eur-zh','120欧元'],
 ['hkd','HKD 120'],['hkd-yuan','HKD 120元'],['hkd-zh','120港元'],['two','AUD 120 和 USD 120'],
 ['conversion','120澳元，按1澳元兑4.50人民币结算']];
const receiptSamples=[
 ['cny','TOTAL CNY 120.00'],['aud','TOTAL AUD 120.00'],['usd','TOTAL US$120.00'],['yuan','合计 120元'],
 ['yen','TOTAL ¥120.00'],['dollar','TOTAL $120.00'],['jpy','TOTAL JPY 120'],['jpy-header','Currency: JPY\nTOTAL ¥120.00'],
 ['jpy-zh','实付 120日元'],['eur','TOTAL EUR 120.00'],['eur-zh','实付 120欧元'],['hkd','TOTAL HKD 120.00'],
 ['hkd-header','Currency: HKD\nTOTAL $120.00'],['hkd-zh','实付 120港元'],['two','TOTAL AUD 120.00\nTOTAL USD 120.00'],
 ['two-mixed','TOTAL JPY 120.00\nTOTAL CNY 120.00']];
async function run(){
 const [deviceUrl,serviceUrl]=process.argv.slice(2);if(!serviceUrl)throw Error('Pass device and isolated FastAPI URLs.');
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
 const rows=[];
 async function reset(p){
   if(await p.locator('#draft').isVisible())await p.locator('#discard').click();
   await p.locator('#expense-text').fill('');
 }
 async function ui(p,mode,via,id,value){
   await reset(p);
   if(via==='text'){
     await p.locator('#expense-text').fill('同行甲垫付晚餐 '+value+'，全组平摊');await p.locator('#parse').click();
     await p.waitForFunction(()=>!document.querySelector('#parse').disabled);
   } else{
     await p.locator('#open-receipt').click();await p.locator('#receipt-text').fill('TRAVEL CAFE\n'+value);
     await p.locator('#receipt-to-draft').click();await p.locator('#draft').waitFor();
     await p.locator('#payer').selectOption({label:'同行甲'});
     await p.locator('#split-mode').selectOption('equal');
     await p.locator('#participants').getByRole('button',{name:'选全组'}).click();
   }
   const form=await p.locator('#draft').isVisible();
   const detail=form?await p.evaluate(()=>({
     currency:document.querySelector('#currency').value,amount:document.querySelector('#amount').value,
     canPost:!document.querySelector('#confirm').disabled,source:document.querySelector('#draft-evidence').textContent.trim(),
     fx:document.querySelector('#fx-currency').value,rate:document.querySelector('#fx-rate').value
   })):{currency:'',amount:'',canPost:false,notice:await p.locator('#split-status').innerText()};
   const before=await p.evaluate(async()=>Studio.service?(await Studio.api('entries')).length:(await SplitDevice.snapshot()).entries.length);
   if(detail.canPost){await p.locator('#confirm').click();await p.locator('#split-status').getByText(/已入账/).waitFor();}
   const posted=await p.evaluate(async count=>{
     const entries=Studio.service?await Studio.api('entries'):(await SplitDevice.snapshot()).entries;
     if(entries.length===count)return null;if(entries.length!==count+1)throw Error('Unexpected ledger length');
     return [...entries].sort((a,b)=>String(a.created).localeCompare(String(b.created))).at(-1).currency;
   },before);
   rows.push({mode,via,id,...detail,posted});
 }
 try{
   for(const [mode,url] of [['device',deviceUrl],['service',serviceUrl]]){
     const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});const p=await ctx.newPage();await p.goto(url);
     await p.locator('#add-first-member').click();
     for(const name of ['同行甲','同行乙']){await p.locator('#member-name').fill(name);await p.locator('#add-member').click();await p.locator('#member-list').getByText(name,{exact:true}).waitFor();}
     await p.locator('#close-members').click();
     for(const [id,src] of textSamples)await ui(p,mode,'text',id,src);
     for(const [id,src] of receiptSamples)await ui(p,mode,'receipt',id,src);
     if(process.env.SPLIT_CURRENCY_EXPECT_REVIEW==='1'){
       for(const [id,src,expected] of [['australian-dollar','AU$120','AUD'],['us-dollar','US$120','USD'],['cn-yuan','CN¥120','CNY']]){
         for(const [via,value] of [['text',src],['receipt','TOTAL '+src]]){
           await ui(p,mode,via,id,value);assert.equal(rows.at(-1).posted,expected);
         }
       }
       await reset(p);await p.locator('#open-receipt').click();
       await p.locator('#receipt-text').fill('CAFE\nCurrency: JPY\nTOTAL ¥120.00');await p.locator('#receipt-to-draft').click();
       await p.locator('#payer').selectOption({label:'同行甲'});await p.locator('#split-mode').selectOption('equal');
       await p.locator('#participants').getByRole('button',{name:'选全组'}).click();await p.locator('#currency').selectOption('CNY');
       assert.equal(await p.locator('#confirm').isDisabled(),true);
       await p.locator('#amount').fill('6.01');await p.locator('#save-draft').click();await p.locator('#saved-strip').waitFor();
       await p.reload();await p.waitForFunction(()=>!document.querySelector('#parse').disabled);await p.locator('#restore-draft').click();
       assert.match(await p.locator('#draft-evidence').textContent(),/JPY/);assert.equal(await p.locator('#amount').inputValue(),'6.01');
       await p.locator('#confirm').click();await p.locator('#split-status').getByText(/已入账/).waitFor();
       const corrected=await p.evaluate(async()=>{
         const entries=Studio.service?await Studio.api('entries'):(await SplitDevice.snapshot()).entries;
         const matches=entries.filter(e=>e.receipt?.source?.includes('JPY')&&e.amount==='6.01');
         return matches.map(e=>[e.currency,e.amount]);
       });
       assert.deepEqual(corrected,[['CNY','6.01']]);rows.push({mode,via:'correction',id:'explicit-user-amount',posted:'CNY 6.01'});
     }
     await reset(p);await p.locator('#manual').click();
     await p.locator('#description').fill('手动锁定汇率');await p.locator('#amount').fill('120');await p.locator('#currency').selectOption('AUD');
     await p.locator('#payer').selectOption({label:'同行甲'});await p.locator('#participants').getByRole('button',{name:'选全组'}).click();
     await p.locator('#split-mode').selectOption('equal');await p.locator('#fx-currency').selectOption('CNY');await p.locator('#fx-rate').fill('4.50');
     await p.locator('#confirm').click();await p.locator('#split-status').getByText(/540.00/).waitFor();
     rows.push({mode,via:'manual-rate',id:'AUD120-CNY4.50',posted:'CNY 540.00'});
     if(mode==='service'){
       for(const [id,val] of textSamples){
         const out=await p.evaluate(async val=>{
           const text='同行甲垫付晚餐 '+val+'，全组平摊',members=await Studio.api('members');
           const proposed={description:'晚餐',amount:'120.00',currency:'AUD',payer:members[0].id,people:members.map(m=>m.id),split_mode:'equal',split_values:{}};
           const native=await Studio.api('drafts/parse',{text});
           const supplied=await Studio.api('drafts/parse',{text,proposal:proposed});
           return {standalone:native.data?.currency||'',proposed:supplied.data?.currency||'',nativeBlocked:native.blocked,proposalBlocked:supplied.blocked};
         },val);
         rows.push({mode,via:'parse-api',id,...out});
       }
     }await ctx.close();
   }
   console.log('Completed '+rows.length+' isolated observations.');
   for(const r of rows.filter(r=>['yen','jpy-symbol','hkd-yuan','jpy-header','two-mixed','conversion'].includes(r.id)))console.log(r.mode,r.via,r.id,JSON.stringify(r.posted??r.proposed??r.notice??r.currency));
   if(process.env.SPLIT_CURRENCY_LOG)await fs.writeFile(process.env.SPLIT_CURRENCY_LOG,JSON.stringify(rows,null,2));
   for(const mode of ['device','service'])for(const [id,expected] of [['aud','AUD'],['cny','CNY'],['usd','USD']])
     for(const via of ['text','receipt'])assert.equal(rows.find(r=>r.mode===mode&&r.id===id&&r.via===via).posted,expected);
   if(process.env.SPLIT_CURRENCY_EXPECT_REVIEW==='1'){
     for(const r of rows){
       const supported={aud:'AUD',usd:'USD',cny:'CNY',yuan:'CNY','australian-dollar':'AUD','us-dollar':'USD','cn-yuan':'CNY'}[r.id];
       if(r.via==='manual-rate' || r.via==='correction')continue;
       if(r.id==='conversion'){
         if(r.via==='text')assert.deepEqual([r.currency,r.amount,r.fx,r.rate,r.posted],['AUD','120.00','CNY','4.50','AUD']);
         continue;
       }
       if(r.via==='parse-api'){
         assert.equal(r.standalone,supported||'',r.id+' standalone');
         assert.equal(r.proposed,supported||'',r.id+' contradictory proposal');
       }else if(!supported){
         assert.equal(r.currency,'',r.mode+' '+r.via+' '+r.id+' unit');
         assert.equal(r.posted,null,r.mode+' '+r.via+' '+r.id+' posted');
         if(r.via==='receipt')assert.ok(r.source.includes('120'),r.id+' retained source');
       }
     }
   }
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
