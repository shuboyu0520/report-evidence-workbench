// Supply the issuer's FY2024 PDFs to exercise the browser's normal upload and question flow.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const {chromium} = require('playwright');

async function run() {
  const [entry, shopify, rogers] = process.argv.slice(2);
  if (!entry || !shopify || !rogers) throw Error('Usage: node check_finance_native_pdf.cjs <URL> <Shopify FY2024 10-K.pdf> <Rogers FY2024 annual report.pdf>');
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  try {
    const page = await browser.newPage();
    await page.goto(entry);
    assert.equal(await page.locator('#report-runtime').innerText(), '浏览器版');
    for (const [file, pageNumber, unit, currency, cases] of [
      [shopify, 77, '百万美元', 'USD', [
        ['2024 年合并净利润是多少？', '2,019'], ['2022 年合并净利润是多少？', '-3,460'],
        ['Shopify 2024 年的净利润是多少？', '2,019'], ['Adobe 2024 年的净利润是多少？', null],
        ['2024 年合并毛利润是多少？', '4,472'], ['2024 年第一季度净利润是多少？', null],
        ['2024 年每股净利润是多少？', null], ['2024 年非 GAAP 净利润是多少？', null],
        ['2030 年净利润是多少？', null], ['2024 年营业收入是多少？', null],
      ]],
      [rogers, 101, '百万加元', 'CAD', [
        ['2024 年合并净利润是多少？', '1,734'], ['2023 年合并净利润是多少？', '849'], ['2024 年营业收入是多少？', '20,604'],
      ]],
    ]) {
      await page.locator('#report-file').setInputFiles(file);
      for (const [question, expected] of cases) {
        await page.locator('#report-question').fill(question);
        await page.locator('#report-ask').click();
        const state = page.locator('.answer-state');
        await state.waitFor({timeout:90000});
        const answer = await page.locator('.answer-text').innerText();
        if (expected === null) {
          assert.notEqual(await state.innerText(), '已定位原表数值', question);
        } else {
          assert.equal(await state.innerText(), '已定位原表数值', answer);
          assert.ok(answer.includes('为 ' + expected + ' ' + unit + '（' + currency + '）'), answer);
          const citation = page.getByRole('link',{name:'原文第 ' + pageNumber + ' 页',exact:true});
          assert.match(await citation.getAttribute('href'), new RegExp('^blob:.*#page=' + pageNumber + '$'));
          assert.match(await page.locator('#report-citations blockquote').innerText(), /years? ended/i);
          const download = page.waitForEvent('download');
          await page.locator('#report-download').click();
          const note = await fs.readFile(await (await download).path(), 'utf8');
          assert.ok(note.includes(question) && note.includes(answer) && note.includes('原文第 ' + pageNumber + ' 页'));
          assert.doesNotMatch(note, /blob:/);
        }
        console.log('PASS', question, expected === null ? 'no exact cell' : answer + ' p.' + pageNumber);
      }
    }
  } finally { await browser.close(); }
}
run().catch(error => {console.error(error); process.exitCode=1;});
