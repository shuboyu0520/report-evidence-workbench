'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {chromium} = require('playwright');
async function run() {
  const [url, shopify, rogers, openText] = process.argv.slice(2);
  if (!openText) throw Error('Supply page URL, Shopify FY2024, Rogers Q4 FY2024 and OpenText Q4 FY2025 PDFs');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  try {
    const page=await browser.newPage();
    await page.goto(url);
    const txt = body=>({name:'年度核对.txt',mimeType:'text/plain',buffer:Buffer.from(body)});
    const header='口径：合并\n期间：年度\n单位：万元\n币种：CNY\n项目 | 2023 年度 | 2024 年度\n';
    const cases=[
      [shopify,[
        ['2024 年净利润同比增长多少？',['1,887','1,429.55%','2,019','132'],77],
        ['2023 年净利润同比变化多少？',['3,592','基期为负','-3,460'],77],
        ['2024 年第四季度毛利润同比是多少？',null],
      ]],
      [rogers,[
        ['2024 年第四季度营收同比增长率是多少？',['2.74%','146','5,335','5,481'],33],
        ['2024 年第四季度营收比 2023 年第三季度增长多少？',null],
      ]],
      [openText,[
        ['OpenText 2025 Q4 净利润同比变化多少？',['-88.37%','-219,390','28,884','248,274'],8],
      ]],
      [txt(header+'净利润 | 0.00 | 1.25'),[['2024 年净利润同比增长多少？',['1.25','基期为零'],1]]],
      [txt(header+'净利润 | (1,234.55) | 2.75'),[['2024 年净利润同比变化多少？',['1,237.30','基期为负'],1]]],
      [txt(header+'净利润 | — | 29'),[['2024 年净利润同比增长多少？',null]]],
      [txt('口径：分部\n'+header+'净利润 | 9 | 20'),[['2024 年净利润同比增长多少？',null]]],
    ];
    for (const [file,queries] of cases) {
      await page.locator('#report-file').setInputFiles(file);
      for (const [q, expected, physicalPage] of queries) {
        await page.locator('#report-question').fill(q);
        await page.locator('#report-ask').click();
        await page.locator('.answer-state').waitFor({timeout:90000});
        const state=await page.locator('.answer-state').innerText();
        if (!expected) assert.ok(!['已定位原表数值','按原表两期数值计算'].includes(state),q);
        else {
          assert.equal(state,'按原表两期数值计算',q);
          const body=page.locator('.derived-answer');
          assert.equal(await body.getByRole('row').count(),3);
          await body.getByText('查看计算公式',{exact:true}).click();
          const answer=await body.innerText();
          for (const item of expected) assert.ok(answer.includes(item),answer);
          assert.ok(answer.includes('差额 ='));
          if (answer.includes('基期为负') || answer.includes('基期为零')) assert.doesNotMatch(answer,/%/);
          const pending=page.waitForEvent('download');
          await page.locator('#report-download').click();
          const note=await fs.readFile(await (await pending).path(),'utf8');
          for (const value of expected) assert.ok(note.includes(value),note);
          assert.ok(note.includes('差额 =') && note.includes('原文第 '+physicalPage+' 页'));
          await page.locator('#notebook-save').click();
          await page.locator('#notebook-open').waitFor();
        }
        console.log('PASS',q,expected?.join(' / ') || 'no supported comparison');
      }
    }
    await page.locator('#finance-notebook > summary').click();
    await page.locator('#notebook-format').selectOption('csv');
    const pending=page.waitForEvent('download');
    await page.locator('#notebook-export').click();
    const csv=await fs.readFile(await (await pending).path(),'utf8');
    assert.ok(csv.includes('"146","2.74"') && csv.includes('"-219390","-88.37"'));
    assert.ok(csv.includes('"1237.30",""') && csv.includes('同比基期'));
    console.log('PASS 6 derived notebook entries export with independent period, delta and percent columns');
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
