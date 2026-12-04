'use strict';
const fs=require('node:fs/promises');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
async function run() {
  const url=process.argv[2],base=process.env.SPLIT_SEARCH_BASELINE==='1';
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  const first=async(p,selector)=>p.locator(selector).first().innerText();
  try{
    const log={};
    for(const width of [390,1140]){
      const ctx=await browser.newContext({viewport:{width,height:842},serviceWorkers:'block'}),p=await ctx.newPage();
      await p.goto(url);await p.locator('#add-first-member').waitFor();assert.equal(await p.locator('#ledger-search').isVisible(),false);
      const fixture=await p.evaluate(()=>{
        const img=document.createElement('canvas').toDataURL('image/jpeg');const entries=[];
        for(let i=0;i<160;i++){
          const time=new Date(Date.UTC(2026,0,5+i,12)).toISOString(), currency=i<143?'AUD':'USD';
          const e={id:'old-'+String(i).padStart(4,'0'),description:'当日公共消费 '+i,created:time,amount:'10.00',currency,payer:1,people:[1,2],
            version:1,split_mode:'equal',split_values:{},receipt:{source:'TOTAL '+currency+' 10',amount:'10.00',currency,image:img}};
          if(i===3){e.description='城南面馆 · 雨天午餐';e.amount='37.19';e.people=[2,3];}
          if(i===5){e.description='已经作废的重复午餐';e.amount='37.19';}
          if(i>=100&&i<136 || i===5){e.statusHistory=[{action:'void',at:time,version:2}];e.version=2;}
          if(i===149)e.description='外币火车票';
          if(i===2){e.description='代付的咖啡';e.amount='12.34';e.currency='CNY';e.fx={currency:'AUD',rate:'0.5',source:'manual',date:null};}
          entries.push(e);
        }
        return {format:SplitBackup.format,version:3,exportedAt:new Date().toISOString(),
          members:[{id:1,name:'付款人',active:true,version:1},{id:2,name:'同行旅客',active:true,version:1},{id:3,name:'以前的队员',active:false,version:2}],
          entries,saved:{version:0,draft:null},repayments:[{id:'already-paid',from:2,to:1,currency:'AUD',cents:375,created:'2026-07-01T12:00:00Z'}]};
      });
      await p.locator('#open-backup').click();await p.locator('#backup-file').setInputFiles({name:'长期旅行.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture))});
      await p.locator('#restore-backup').click();await p.locator('#backup-message').getByText(/已恢复/).waitFor();await p.locator('#close-backup').click();
      const initial={rows:await p.locator('#ledger > details[data-id]').count(),voids:await p.locator('#voided-list > details[data-id]').count(),images:await p.locator('.ledger-card img').count(),
        search:await p.locator('#ledger-search').isVisible(),total:await first(p,'#total'),settlement:await first(p,'#settlement')};
      log[width]={initial};assert.match(initial.total,/1083.36/);
      if(base){
        assert.equal(initial.rows,106);assert.equal(initial.voids,37);assert.equal(initial.search,false);
        const all=await p.locator('#ledger > details > summary strong').allTextContents();log[width].oldPosition=all.indexOf('城南面馆 · 雨天午餐')+1;
        assert.ok(log[width].oldPosition>70);await ctx.close();continue;
      }
      const field=p.locator('#ledger-search');assert.ok(initial.rows<=20);assert.ok(initial.voids<=20);assert.equal(initial.images,0);
      await p.locator('#ledger-next').click();assert.equal(await p.locator('#ledger > details > summary').first().evaluate(e=>e===document.activeElement),true);
      await p.locator('#ledger-prev').click();
      await p.locator('#voided-summary').click();await p.locator('#voided-next').click();
      assert.equal(await p.locator('#voided-list > details').count(),17);
      await p.locator('#voided-prev').click();await p.locator('#voided-summary').click();
      await field.fill('以前的队员');assert.equal(await p.locator('#ledger > details[data-id]').count(),1);
      await field.fill('当日公共消费 98');assert.equal(await p.locator('#ledger > details[data-id]').count(),1);
      await field.fill('37.19');assert.equal(await p.locator('#ledger > details[data-id]').count(),1);assert.equal(await p.locator('#voided-list > details[data-id]').count(),1);
      await field.fill('6.17');assert.match(await p.locator('#ledger').innerText(),/代付的咖啡/);
      await field.fill('12.34');assert.match(await p.locator('#ledger').innerText(),/代付的咖啡/);
      await field.fill('城南面馆');assert.equal(await first(p,'#total'),initial.total);assert.equal(await first(p,'#settlement'),initial.settlement);
      assert.match(await p.locator('#ledger').innerText(),/入账 2026-01-/);
      assert.match(await p.locator('#ledger-matches').innerText(),/AUD 整本账/);
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await p.locator('#ledger > details > summary').click();await p.locator('#ledger .bill-evidence summary').click();
      await p.locator('#ledger img').waitFor();assert.equal(await p.locator('#ledger img').count(),1);await p.locator('#ledger .edit-entry').click();
      assert.equal(await p.locator('#description').inputValue(),'城南面馆 · 雨天午餐');await p.locator('#discard').click();
      p.once('dialog',d=>d.accept());await p.locator('#ledger .expense-status-action').click();
      await p.locator('#voided-list').getByText(/城南面馆/).waitFor();
      assert.match(await first(p,'#total'),/1046.17/);await p.locator('#voided-list > details > summary').click();
      p.once('dialog',d=>d.accept());await p.locator('#voided-list .expense-status-action').click();await p.locator('#ledger').getByText(/城南面馆/).waitFor();
      assert.equal(await first(p,'#total'),initial.total);assert.equal(await first(p,'#settlement'),initial.settlement);
      await field.fill('不存在的费用');assert.equal(await p.locator('#ledger > details[data-id]').count(),0);
      await p.locator('#clear-ledger-search').click();assert.equal(await field.inputValue(),'');
      await field.fill('外币火车票');await p.locator('#ledger-other-currencies').getByRole('button',{name:/USD/}).click();
      assert.equal(await p.locator('#currency-view').inputValue(),'USD');assert.match(await p.locator('#ledger').innerText(),/外币火车票/);
      await p.locator('#open-activities').click();await p.locator('#activity-name').fill('另一次旅行');await p.locator('#create-activity button').click();
      await p.locator('#add-first-member').waitFor();assert.equal(await field.isVisible(),false);assert.equal(await field.inputValue(),'');
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      log[width].checks='member, original/settlement amount, void/restore, zero, clear, cross-currency, scoped activity; totals and repayments intact';
      await ctx.close();
    }
    if(process.argv[3]){
      const page=await browser.newPage({viewport:{width:960,height:800},serviceWorkers:'block'});
      await page.goto(process.argv[3]);await page.locator('#add-first-member').waitFor();
      const seeded=await page.evaluate(async()=>{
        const a=await Studio.api('members',{name:'聚餐发起人'}),b=await Studio.api('members',{name:'参与用餐者'});
        for(let i=0;i<112;i++){
          const id=crypto.randomUUID(),data={description:i===0?'最早的一笔餐费':'中途消费 '+i,amount:'3.51',currency:i>107?'USD':'CNY',payer:a.id,people:[a.id,b.id],split_mode:'equal',split_values:{}};
          const e=await Studio.api('entries',{id,data});
          if(i===4)await Studio.api('entries/'+id+'/status',{version:e.version,action:'void'},'PUT');
        }
        return (await Studio.api('entries?include_voided=true')).length;
      });
      await page.reload();await page.locator('#ledger-search').waitFor();
      await page.locator('#currency-view').selectOption('CNY');
      assert.equal(seeded,112);assert.equal(await page.locator('#ledger > details').count(),20);
      const initial=await page.locator('#total').innerText(),balance=await page.locator('#settlement').innerText();
      assert.match(initial,/375.57/);await page.locator('#ledger-search').fill('最早');
      assert.equal(await page.locator('#ledger > details').count(),1);
      await page.locator('#ledger > details > summary').click();await page.locator('#ledger .edit-entry').click();
      assert.equal(await page.locator('#description').inputValue(),'最早的一笔餐费');await page.locator('#discard').click();
      await page.locator('#ledger-search').fill('中途消费 4');assert.equal(await page.locator('#voided-list > details').count(),1);
      await page.locator('#ledger-search').fill('3.51');assert.equal(await page.locator('#total').innerText(),initial);assert.equal(await page.locator('#settlement').innerText(),balance);
      await page.locator('#currency-view').selectOption('USD');assert.equal(await page.locator('#ledger > details').count(),4);assert.match(await page.locator('#total').innerText(),/14.04/);
      log.service={seeded,confirmedCny:107,voidCny:1,totalCny:initial,totalUsd:await page.locator('#total').innerText(),balanceCny:balance};await page.close();
    }
    console.log(JSON.stringify(log,null,2));if(process.env.SPLIT_SEARCH_LOG)await fs.writeFile(process.env.SPLIT_SEARCH_LOG,JSON.stringify(log,null,2));
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
