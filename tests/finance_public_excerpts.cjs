'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require('playwright');

async function main(){
  const [url,images]=process.argv.slice(2);
  const cases=[
    {id:'alphabet',page:5,year:'350,018 百万美元',prior:'73,795 百万美元',official:'s206.q4cdn.com'},
    {id:'tencent',page:124,year:'196,467 百万元人民币',prior:'118,048 百万元人民币',parent:'194,073 百万元人民币',official:'static.www.tencent.com'},
    {id:'xiaomi',page:230,year:'365,906,350 千元人民币',prior:'17,474,196 千元人民币',parent:'23,658,126 千元人民币',official:'www1.hkexnews.hk'},
  ];
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const c=await browser.newContext({viewport:{width:320,height:720},acceptDownloads:true});
    const p=await c.newPage(),external=[];
    c.on('request',r=>{if(cases.some(item=>new URL(r.url()).hostname===item.official))external.push(r.url());});
    await p.goto(url);await p.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
    const select=p.getByRole('combobox',{name:'选择上市公司'}), action=p.locator('#report-example'), q=p.locator('#report-question');
    assert.equal(await select.inputValue(),'alphabet');assert.equal(await q.inputValue(),'');
    assert.ok(await p.locator('#report-answer-card').isHidden());
    if(images){
      await fs.mkdir(images,{recursive:true});
      const desktop=await c.newPage();await desktop.setViewportSize({width:1440,height:950});
      await desktop.goto(url);await desktop.locator('.news-headline, #daily-sources:visible').first().waitFor();
      await desktop.screenshot({path:path.join(images,'财报首页-桌面.png')});await desktop.close();
    }
    await c.setOffline(true);await p.reload();
    for(let i=0;i<cases.length;i++){
      const item=cases[i], original=p.locator('#filing-official');
      await select.focus();await select.press('Home');
      for(let n=0;n<i;n++)await select.press('ArrowDown');
      assert.equal(await select.inputValue(),item.id);
      const pdf=new URL(await original.getAttribute('href'));
      assert.equal(pdf.hostname,item.official);assert.equal(pdf.hash,'#page='+item.page);
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      if(images && item.id==='tencent'){
        await select.evaluate(el=>el.scrollIntoView({block:'center'}));
        await p.screenshot({path:path.join(images,'公开财报-手机.png')});
      }
      await p.keyboard.press('Tab');assert.equal(await action.evaluate(n=>n===document.activeElement),true);await p.keyboard.press('Enter');
      const answer=p.locator('.answer-text'), state=p.locator('.answer-state');
      await state.waitFor();assert.equal(await state.innerText(),'已定位原表数值');assert.ok((await answer.innerText()).includes(item.year));
      assert.equal(await p.locator('.citation-heading a').first().getAttribute('href'),pdf.href);
      assert.ok((await p.locator('#report-source-meta').innerText()).includes('年度栏摘录'));
      await q.fill('2023 年合并净利润是多少？');await p.locator('#report-ask').click();
      await state.waitFor();assert.ok((await answer.innerText()).includes(item.prior));
      if(item.parent){
        await q.fill('2024 年归母净利润是多少？');await p.locator('#report-ask').click();await state.waitFor();
        assert.equal(await state.innerText(),'已定位原表数值');assert.ok((await answer.innerText()).includes(item.parent));
        const download=p.waitForEvent('download');await p.locator('#report-download').click();
        const note=await fs.readFile(await (await download).path(),'utf8');assert.ok(note.includes(item.parent));assert.ok(note.includes(pdf.href));
      }
      await q.fill('2024 年第四季度归母净利润是多少？');await p.locator('#report-ask').click();await state.waitFor();
      assert.notEqual(await state.innerText(),'已定位原表数值');
      await p.locator('#report-remove').click();assert.equal(await select.evaluate(n=>n===document.activeElement),true);
      await q.fill('');console.log('PASS offline keyboard, official reference, period and units:',item.id);
    }
    assert.deepEqual(external,[]);
    // Exercise the external navigation independently from PDF downloads. Hash and PDF page contents are audited separately.
    await c.setOffline(false);await c.route('https://www1.hkexnews.hk/**',r=>r.fulfill({contentType:'text/html',body:'Reference navigation'}));
    const expected=await p.locator('#filing-official').getAttribute('href');
    await action.click();await p.locator('.answer-state').waitFor();
    for(let n=0;n<2;n++){
      const popup=p.waitForEvent('popup');await p.locator('.citation-heading a').first().click();
      const tab=await popup;await tab.waitForURL(expected);await tab.close();
    }
    assert.equal(external.length,2);
    console.log('PASS no automatic issuer requests, repeated explicit official-page navigation');
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
