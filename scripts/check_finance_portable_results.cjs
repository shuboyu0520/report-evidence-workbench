'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');
async function save(p) {
  await p.locator('#notebook-save').click();
  await p.getByRole('button',{name:'已加入底稿'}).waitFor();
}
async function question(p,text) {
  await p.locator('#report-question').fill(text);
  await p.locator('#report-ask').click();
  await p.locator('.answer-state').waitFor({timeout:120000});
}
async function main() {
  const [url,tencent,shopify,rogers]=process.argv.slice(2);
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const p=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    await p.goto(url);
    await p.locator('#report-file').setInputFiles(tencent);
    await question(p,'2024 年合并净利润是多少？');
    await p.getByRole('button',{name:'与 2023 财年 比较'}).waitFor();
    await save(p);
    await p.locator('#report-compare').click();
    await p.locator('.answer-text').filter({hasText:'66.43%'}).waitFor();
    assert.equal(await p.locator('#report-compare').isVisible(),false);
    await save(p);
    await p.locator('#report-file').setInputFiles(shopify);
    await question(p,'2024 年按经营现金流减购买固定资产现金支出计算自由现金流是多少？');
    await p.locator('.answer-state').filter({hasText:'按所选现金流口径计算'}).waitFor();
    assert.equal(await p.locator('#report-compare').isVisible(),false);
    await save(p);
    await p.locator('#report-file').setInputFiles(rogers);
    await question(p,'2024 Q4 营业收入是多少？');
    await p.getByRole('button',{name:'与 2023 财年 Q4 比较'}).click();
    await p.locator('.answer-text').filter({hasText:'2.74%'}).waitFor();
    await save(p);
    await p.locator('#report-file').setInputFiles({name:'single.txt',mimeType:'text/plain',
      buffer:Buffer.from('口径：合并\n期间：年度\n单位：万元\n币种：CNY\n项目|2024 年度\n净利润|15')});
    await question(p,'2024 年合并净利润是多少？');
    await p.locator('.answer-state').filter({hasText:'已定位原表数值'}).waitFor();
    assert.equal(await p.locator('#report-compare').isVisible(),false);
    await p.locator('#finance-notebook > summary').click();
    await p.locator('#notebook-format').selectOption('backup');
    const waiting=p.waitForEvent('download');await p.locator('#notebook-export').click();
    const content=await fs.readFile(await (await waiting).path()), data=JSON.parse(content);
    assert.equal(data.entries.length,4);
    assert.equal(data.entries[0].fact.value,'196,467');
    assert.equal(data.entries[1].comparison.percent,'66.43');
    assert.equal(data.entries[2].calculation.value,'1,597');
    assert.equal(data.entries[3].comparison.percent,'2.74');
    assert.deepEqual(data.entries.map(e=>e.citations[0].page),[124,124,79,33]);
    assert.equal(new Set(data.entries.map(e=>e.original.sha256)).size,3);
    const dest=await browser.newPage();
    await dest.goto(url);await dest.locator('#finance-notebook > summary').click();
    await dest.locator('#notebook-import').setInputFiles({name:'底稿.json',mimeType:'application/json',buffer:content});
    await dest.getByRole('button',{name:'确认添加'}).click();
    await dest.locator('#notebook-import-status').filter({hasText:'已添加 4 条'}).waitFor();
    await dest.locator('#notebook-format').selectOption('print');await dest.locator('#notebook-export').click();
    const paper=dest.getByRole('dialog',{name:'打印核对底稿'}), rendered=await paper.innerText();
    for(const token of ['196,467','66.43%','1,597','2.74%','原文第 124 页','原文第 79 页','原文第 33 页','从备份导入']) assert.ok(rendered.includes(token),token);
    console.log(JSON.stringify({records:data.entries.length,issuers:3,backupBytes:content.length,physicalPages:[124,79,33],annual:'66.43%',quarter:'2.74%',cashFlow:'1,597',restoredPrint:true}));
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
