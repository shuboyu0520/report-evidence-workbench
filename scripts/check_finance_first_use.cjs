'use strict';

const assert = require('node:assert/strict');
const {chromium} = require('playwright');

async function run() {
  const entry = process.argv[2];
  if (!entry) throw Error('Pass the served URL of evidence-review.html.');
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_BIN});
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({viewport:{width, height:820}});
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(entry);
      const question = page.locator('#report-question');
      const example = page.locator('#report-example');
      await question.fill('我的问题');
      assert.equal(await example.isVisible(), false);
      await question.fill('');
      await example.click();
      const answer = page.locator('.answer-text');
      await answer.waitFor();
      assert.match(await answer.innerText(), /2024 年营业收入为 350,018 百万美元（USD）/);
      const official = page.getByRole('link', {name:'原文第 5 页'});
      assert.equal(await official.getAttribute('href'), 'https://s206.q4cdn.com/479360582/files/doc_financials/2024/q4/2024q4-alphabet-earnings-release.pdf#page=5');
      assert.match(await page.locator('#report-citations').innerText(), /307,394.*350,018/);
      await question.fill('Alphabet 2023 年净利润是多少？');
      await page.locator('#report-ask').click();
      await page.getByText(/2023 年净利润为 73,795 百万美元/).waitFor();
      await question.fill('Alphabet 2024 年第四季度营收是多少？');
      await page.locator('#report-ask').click();
      await page.getByText(/没有定位到可直接回答/).waitFor();
      await page.locator('#report-remove').click();
      assert.equal(await question.inputValue(), 'Alphabet 2024 年第四季度营收是多少？');
      await question.fill('');
      await example.click();
      await answer.waitFor();
      await page.locator('#report-remove').click();
      assert.equal(await question.inputValue(), '');
      assert.equal(await example.isVisible(), true);
      assert.equal(await page.locator('#report-answer-card').isVisible(), false);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      if (await page.locator('#report-runtime').innerText() === '浏览器版') {
        await page.locator('#report-file').setInputFiles({
          name:'own.txt', mimeType:'text/plain', buffer:Buffer.from('口径：合并\n期间：年度\n单位：万元\n币种：CNY\n项目 | 2023 年度\n营业收入 | 9')
        });
        await question.fill('2023 年合并营业收入是多少？');
        await page.locator('#report-ask').click();
        await page.getByText(/2023 年营业收入为 9 万元/).waitFor();
        assert.equal(await page.locator('#report-citations a').count(), 0);
        if (width === 1280 && new URL(entry).hostname === '127.0.0.1') {
          await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, {timeout:20000});
          await page.context().setOffline(true);
          await page.reload();
          await page.locator('#report-example').click();
          await page.getByText(/2024 年营业收入为 350,018 百万美元/).waitFor();
          console.log('PASS installed offline shell and public report');
        }
      }
      assert.deepEqual(errors, []);
      await page.close();
      console.log('PASS demo, period guard, source replacement and layout: ' + width + 'px');
    }
    const page = await browser.newPage();
    await page.goto(entry + '#cohort=expedia-replay&case=E09');
    await page.waitForURL(/archive-review\.html#cohort=expedia-replay&case=E09$/);
    await page.getByRole('link', {name:'体验财报查证'}).click();
    await page.waitForURL(url => url.pathname.endsWith('/evidence-review.html') && !url.hash);
    await page.locator('#report-example').waitFor();
    console.log('PASS existing archive link and return to product');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
