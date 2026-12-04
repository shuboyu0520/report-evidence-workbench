const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {chromium}=require('playwright');
(async()=>{
  const [url,folder,mode='verify',captureDir]=process.argv.slice(2);
  if(captureDir)fs.mkdirSync(captureDir,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  try{
    const p=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    await p.goto(url);
    for(const [file,physical,weeks] of [['MTR-FY2024-HK-holdout.pdf',182,false],['WoolworthsGroup-FY2024.pdf',55,true],['TelstraGroup-FY2024.pdf',91,false],['AU-independent-annual-175.pdf',60,false]]) {
      await p.locator('#report-file').setInputFiles(path.join(folder,file));
      const tasks=physical===60?['公司 2026 财年的合并营业总收入是多少？','公司 2026 财年的合并净利润是多少？']:
        ['2024 年全年合并营业收入是多少？','2024 年度合并净利润是多少？','2024 年净利润同比变动多少？'];
      for(const question of tasks) {
        await p.locator('#report-question').fill(question);await p.locator('#report-ask').click();
        await p.locator('.answer-state').waitFor({timeout:120000});
        const state=await p.locator('.answer-state').innerText(),answer=await p.locator('.answer-text').innerText();
        const refs=await p.locator('.citation-heading a').allInnerTexts();
        const observation={file,question,state,answer,refs};
        if(mode==='verify') {
          assert.equal(state,'相关原文');assert.ok(refs.includes('原文第 '+physical+' 页'));
          assert.ok(answer.includes('正式报表'));
          if(weeks)assert.match(answer,/52 周与 53 周/);
          if(physical===60) {
            const quote=await p.locator('.citation blockquote').first().innerText();
            observation.quote=quote;
            assert.match(quote,/For the 52 weeks ended 28 June 2026/);
            assert.match(quote,question.includes('收入')?/Total operating revenue 45,722 44,487/:/Profit for the period 1,090 1,079/);
            assert.doesNotMatch(quote,/Basis of preparation|Director[s’']* Report|Additional information|段落/);
            assert.equal(await p.locator('#notebook-save').isVisible(),false);
            if(captureDir)await p.locator('#report-answer-card').screenshot({path:path.join(captureDir,question.includes('收入')?'coles-revenue.png':'coles-profit.png')});
          }
          const link=p.locator('.citation-heading a').filter({hasText:'原文第 '+physical+' 页'}).first();
          await link.click();await p.locator('#source-viewer[open] [data-view=position]').getByText('第 '+physical+' /',{exact:false}).waitFor();
          observation.openedPage=physical;
          if(captureDir && physical===60 && question.includes('收入')){
            await p.locator('#source-viewer canvas:visible').first().waitFor();
            await p.screenshot({path:path.join(captureDir,'coles-source-page-60.png')});
          }
          await p.keyboard.press('Escape');
        }
        console.log(JSON.stringify(observation));
      }
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
