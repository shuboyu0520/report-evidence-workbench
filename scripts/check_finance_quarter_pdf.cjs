// Verify mixed-period and non-calendar-year earnings releases through the public browser UI.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {chromium} = require('playwright');

async function run() {
  const [entry, rogers, openText] = process.argv.slice(2);
  if (!entry || !rogers || !openText) throw Error('Supply page URL, Rogers Q4 2024 PDF and OpenText Q4 2025 PDF.');
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  try {
    const page = await browser.newPage();
    await page.goto(entry);
    for (const [file, cells] of [
      [rogers, [
        ['2024 年第四季度营业收入是多少？','5,481 百万加元（CAD）','2024-12-31',33],
        ['2024 年度营业收入是多少？','20,604 百万加元（CAD）','2024-12-31',33],
        ['截至2023年12月31日的三个月净利润是多少？','328 百万加元（CAD）','2023-12-31',33],
        ['2024 年第三季度净利润是多少？'],['2024 年第四季度调整后净利润同比增长是多少？'],
        ['2023 年第四季度营业收入是多少？'], ['2024 年第四季度归母净利润是多少？'],
      ]],
      [openText, [
        ['2025 财年第四季度净利润是多少？','28,884 千美元（USD）','2025-06-30',8],
        ['OpenText 2025 Q4 净利润是多少？','28,884 千美元（USD）','2025-06-30',8],
        ['截至2024-06-30的季度净利润是多少？','248,274 千美元（USD）','2024-06-30',8],
        ['截至2025年12月31日的三个月净利润是多少？'],['2025 年第二季度净利润是多少？'],
        ['2025 年第四季度调整后净利润是多少？'], ['2025 年第四季度每股净利润是多少？'],
      ]],
    ]) {
      await page.locator('#report-file').setInputFiles(file);
      for (const [question, value, end, number] of cells) {
        await page.locator('#report-question').fill(question);
        await page.locator('#report-ask').click();
        const state = page.locator('.answer-state');
        await state.waitFor({timeout:90000});
        if (!value) assert.notEqual(await state.innerText(),'已定位原表数值',question);
        else {
          assert.equal(await state.innerText(),'已定位原表数值',question);
          const answer = await page.locator('.answer-text').innerText();
          assert.ok(answer.includes('为 ' + value) && answer.includes(end),answer);
          assert.match(await page.getByRole('link',{name:'原文第 '+number+' 页',exact:true}).first().getAttribute('href'),new RegExp('#page='+number+'$'));
          const pending = page.waitForEvent('download');
          await page.locator('#report-download').click();
          const note = await fs.readFile(await (await pending).path(),'utf8');
          assert.ok(note.includes(end) && note.includes(value) && note.includes('原文第 '+number+' 页'));
          if (file === rogers) assert.match(note, /All dollar amounts are in Canadian dollars/i);
          if (question === cells[0][0]) {
            await page.locator('#notebook-save').click();
            await page.locator('#notebook-open').waitFor();
          }
        }
        console.log('PASS', question, value || 'no exact claim');
      }
    }
    if (!await page.locator('#finance-notebook').evaluate(el=>el.open)) await page.locator('#finance-notebook > summary').click();
    await page.locator('#notebook-format').selectOption('csv');
    const download = page.waitForEvent('download');
    await page.locator('#notebook-export').click();
    const csv = await fs.readFile(await (await download).path(),'utf8');
    assert.ok(csv.includes('2024-12-31') && csv.includes('"营业收入","5481","百万加元","CAD"'));
    assert.ok(csv.includes('2025-06-30') && csv.includes('"净利润","28884","千美元","USD"'));
    assert.doesNotMatch(csv,/blob:/);
    console.log('PASS independent notes exported together as structured CSV');
  } finally { await browser.close(); }
}
run().catch(err => {console.error(err); process.exitCode = 1;});
