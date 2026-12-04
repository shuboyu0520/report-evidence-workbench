'use strict';
const {strict:assert}=require('node:assert');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');

async function saveEvidence(page,name,value) {
  const body='口径：合并\n期间：年度\n单位：万元\n币种：CNY\n项目 | 2024 年度\n营业收入 | '+value;
  await page.locator('#report-file').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(body)});
  await page.locator('#report-question').fill('2024 年合并营业收入是多少？');
  await page.locator('#report-ask').click();
  await page.locator('#notebook-save').click();
  await page.getByRole('button',{name:'已加入底稿'}).waitFor();
}

async function run() {
  const [url,pdf]=process.argv.slice(2);
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const ctx=await browser.newContext({viewport:{width:390,height:844}});
    const page=await ctx.newPage();
    await page.goto(url);
    await saveEvidence(page,'研究底稿 A.txt','1431');
    await saveEvidence(page,'PRIVATE-OTHER-ISSUER.txt','7552');
    await page.locator('#finance-notebook > summary').click();
    const scope=page.locator('#notebook-scope');
    const selected=await scope.locator('option').filter({hasText:'研究底稿 A'}).getAttribute('value');
    await scope.selectOption(selected);
    await page.getByRole('button',{name:'导出所示 1 条'}).waitFor();
    assert.equal(await page.locator('#notebook-items li').count(),1);
    await page.locator('#notebook-format').selectOption('csv');
    const dl=page.waitForEvent('download');await page.locator('#notebook-export').click();
    const csv=await fs.readFile(await (await dl).path(),'utf8');
    assert.match(csv,/1431/);assert.doesNotMatch(csv,/PRIVATE-OTHER|7552/);
    await page.locator('#notebook-format').selectOption('print');
    await page.locator('#notebook-export').click();
    await page.getByRole('dialog',{name:'打印核对底稿'}).waitFor();
    assert.match(await page.locator('.evidence-paper').innerText(),/1431/);
    assert.doesNotMatch(await page.locator('.evidence-paper').innerText(),/PRIVATE-OTHER|7552/);
    const pdfBytes=await page.pdf({path:pdf,printBackground:true,tagged:true});
    assert.ok(pdfBytes.length>5000);
    await page.getByRole('button',{name:'返回底稿'}).click();
    assert.equal(await page.locator('.evidence-paper').count(),0);
    // Removing the last note from the selected group must not export another report.
    const other=await ctx.newPage();
    await other.goto(url);
    await other.locator('#finance-notebook > summary').click();
    const group=other.locator('#notebook-items li').filter({hasText:'研究底稿 A'});
    await group.getByRole('button',{name:/从底稿移除/}).click();
    await page.getByText('这份资料目前没有摘录。可切换范围查看其他底稿。').waitFor();
    assert.equal(await page.locator('#notebook-export').isVisible(),false);
    await scope.selectOption('');
    await page.getByRole('button',{name:'导出所示 1 条'}).waitFor();
    assert.match(await page.locator('#notebook-items').innerText(),/PRIVATE-OTHER/);
    console.log('PASS scoped CSV / actual print PDF, return to work, cross-tab removal preserves an empty scope');
  } finally {await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
