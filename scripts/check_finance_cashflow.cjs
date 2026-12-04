'use strict';
const {chromium}=require('playwright');
const fs=require('node:fs/promises');
const assert=require('node:assert/strict');

async function run(){
  const [url,shopify,rogers,unsupported]=process.argv.slice(2);
  if (!url||!shopify||!rogers) throw Error('Supply the reader URL and the original Shopify and Rogers FY2024 PDFs.');
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const page=await browser.newPage();
    await page.goto(url);
    const source='已定位原表数值', calc='按所选现金流口径计算';
    async function ask(q,state,answer,sourcePage){
      await page.locator('#report-question').fill(q);
      await page.locator('#report-ask').click();
      await page.locator('.answer-state').waitFor({timeout:90000});
      const result=await page.locator('.answer-state').innerText();
      const derived=page.locator('.derived-answer');
      if (result===calc) {
        assert.equal(await derived.getByRole('row').count(),2);
        await derived.getByText('查看计算公式',{exact:true}).click();
      }
      const response=await (result===calc ? derived : page.locator('.answer-text')).innerText();
      if (state) assert.equal(result,state,q);
      else assert.ok(![source,calc,'按原表两期数值计算'].includes(result),q);
      if (answer) assert.ok(response.includes(answer),response);
      if (sourcePage) await page.locator('#report-citations').getByText('原文第 '+sourcePage+' 页',{exact:true}).waitFor();
      console.log('PASS',q,result,answer||'');
    }
    await page.locator('#report-file').setInputFiles(shopify);
    await ask('What was operating cash flow in FY2024?',source,'1,616 百万美元',79);
    await ask('2022 年净经营现金流是多少？',source,'-136 百万美元',79);
    await ask('2024 年经营现金流同比增长多少？','按原表两期数值计算','71.19%',79);
    await ask('2024 年自由现金流是多少？','相关原文','可问',79);
    assert.ok(await page.locator('#notebook-save').isHidden());
    await ask('2024 年按经营现金流减购买固定资产现金支出计算自由现金流是多少？',calc,'1,616 − 19 = 1,597',79);
    const pending=page.waitForEvent('download');
    await page.locator('#report-download').click();
    const note=await fs.readFile(await (await pending).path(),'utf8');
    assert.ok(note.includes('1,597 百万美元')&&note.includes('Purchases of property and equipment')&&note.includes('Net cash provided by operating activities'));
    await page.locator('#notebook-save').click();
    await page.locator('#notebook-open').waitFor();
    await ask('2024 年第四季度经营现金流是多少？',null);
    await ask('2024 年前三季度经营现金流是多少？',null);
    await ask('2024 年净利润是多少？',source,'2,019 百万美元',77);
    await page.locator('#report-file').setInputFiles(rogers);
    await ask('2024 年经营活动产生的现金流量净额是多少？',source,'5,680 百万加元',105);
    await ask('2024 年按经营现金流减购买固定资产现金支出计算自由现金流是多少？','相关原文','无法从同一张',105);
    if (unsupported) {
      await page.locator('#report-file').setInputFiles(unsupported);
      await ask('2024 年经营现金流是多少？',null);
    }
    await page.locator('#finance-notebook > summary').click();
    await page.locator('#notebook-format').selectOption('csv');
    const download=page.waitForEvent('download');
    await page.locator('#notebook-export').click();
    const csv=await fs.readFile(await (await download).path(),'utf8');
    assert.ok(csv.includes('"1616","-19","1597"'));
    console.log('PASS cited worksheet/TXT and numeric CSV, page and units preserved');
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
