'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');

async function main(){
  const [entry,tencent,xiaomi,mode='verify']=process.argv.slice(2);
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    await page.goto(entry);
    for (const [file,p,denom,tasks,pct] of [
      [tencent,124,'百万元人民币',[['2024 年合并净利润是多少？','196,467'],['2023 年合并净利润是多少？','118,048'],['2024 年合并营业利润是多少？','208,099'],['2024 年合并营业收入是多少？','660,257'],['2023 年合并营业收入是多少？','609,015']], '66.43%'],
      [xiaomi,230,'千元人民币',[['2024 年合并营业收入是多少？','365,906,350'],['2024 年合并净利润是多少？','23,578,449'],['2023 年合并净利润是多少？','17,474,196']], '34.93%'],
    ]){
      await page.locator('#report-file').setInputFiles(file);
      for (const [q,number] of tasks){
        await page.locator('#report-question').fill(q);await page.locator('#report-ask').click();
        await page.locator('.answer-state').waitFor({timeout:150000});
        const state=await page.locator('.answer-state').innerText(),answer=await page.locator('.answer-text').innerText();
        const pages=await page.locator('.citation-heading a').allInnerTexts();
        console.log(JSON.stringify({q,state,answer,refs:pages}));
        if(mode==='verify'){
          assert.equal(state,'已定位原表数值');assert.ok(answer.includes(number+' '+denom+'（CNY）'),answer);
          assert.ok(pages.includes('原文第 '+p+' 页'));
        }
      }
      await page.locator('#report-question').fill('2024 年合并净利润同比增长多少？');
      await page.locator('#report-ask').click();
      await page.locator('.answer-state').waitFor({timeout:150000});
      const comparison=await page.locator('#report-answer').innerText();
      console.log(JSON.stringify({p,comparison}));
      if (mode==='verify') {
        assert.ok(comparison.includes(pct),comparison);
        assert.ok(comparison.includes(denom+'（CNY）'),comparison);
        assert.ok((await page.locator('.citation-heading a').allInnerTexts()).includes('原文第 '+p+' 页'));
      }
    }
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
