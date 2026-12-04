'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');

async function savedNote(page) {
  const pending = page.waitForEvent('download');
  await page.locator('#report-download').click();
  const file = await pending;
  assert.equal(file.suggestedFilename(), '财报查证摘录.txt');
  return fs.readFile(await file.path(), 'utf8');
}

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
      if (process.env.FINANCE_QA_DIR) {
        await fs.mkdir(process.env.FINANCE_QA_DIR, {recursive:true});
        await page.locator('.news-headline, #daily-sources:visible').first().waitFor();
        await page.screenshot({path:path.join(process.env.FINANCE_QA_DIR, 'finance-' + width + '.png'), fullPage:true});
      }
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
      const note = await savedNote(page);
      for (const expected of ['资料：Alphabet', '问题：Alphabet 2024', '350,018', '数值所属期间：2024 年度', '单位：百万美元（USD）',
        '查证状态：已定位原表数值', '原文第 5 页', await official.getAttribute('href')]) assert.ok(note.includes(expected), expected);
      await question.fill('Alphabet 2023 年净利润是多少？');
      assert.equal(await page.locator('#report-download').isVisible(), false);
      await page.locator('#report-ask').click();
      await page.getByText(/2023 年净利润为 73,795 百万美元/).waitFor();
      assert.match(await savedNote(page), /数值所属期间：2023 年度/);
      await question.fill('Alphabet 2024 年第四季度营收是多少？');
      await page.locator('#report-ask').click();
      await page.getByText(/没有定位到可直接回答/).waitFor();
      assert.doesNotMatch(await savedNote(page), /查证状态：已定位原表数值|数值所属期间/);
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
        const ownNote = await savedNote(page);
        assert.match(ownNote, /资料：own.txt/);
        assert.match(ownNote, /单位：万元（CNY）/);
        assert.doesNotMatch(ownNote, /blob:|Alphabet|q4cdn/);
        await page.locator('#report-file').setInputFiles({
          name:'mixed.txt', mimeType:'text/plain', buffer:Buffer.from('口径：合并\n期间：年度\n单位：万元\n单位：亿元\n币种：CNY\n项目 | 2023 年度\n营业收入 | 9')
        });
        await page.locator('#report-ask').click();
        await page.getByText(/没有定位到可直接回答/).waitFor();
        assert.doesNotMatch(await savedNote(page), /查证状态：已定位原表数值|数值所属期间/);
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
    const news = await browser.newPage({viewport:{width:360,height:760},serviceWorkers:'block'});
    await news.route('**/studio/finance-daily.json', route => route.fulfill({
      json:{date:'2020-01-01', status:'stale', engine:'rules', items:[1,2,3].map(n => ({
        title:'公告 ' + n, question:'财报是否披露相关风险 ' + n + '？', source:'香港金融管理局',
        url:'https://www.hkma.gov.hk/gb_chi/news-and-media/press-releases/', published_at:'2020-01-01',
      }))},
    }));
    await news.route('https://raw.githubusercontent.com/**', route => route.abort());
    await news.goto(entry);
    if (await news.locator('#report-runtime').innerText() === '浏览器版') {
      await news.getByRole('link',{name:'公告 1'}).waitFor();
      assert.equal(await news.locator('.news-headline:visible').count(), 1);
      assert.match(await news.locator('#daily-status').innerText(), /最近可用/);
      await news.locator('#daily-more').click();
      assert.equal(await news.locator('.news-headline:visible').count(), 3);
      await news.locator('.daily-question').nth(1).click();
      assert.equal(await news.locator('#report-question').inputValue(), '财报是否披露相关风险 2？');
      assert.match(await news.locator('#report-ask-status').innerText(), /添加要核对/);
      console.log('PASS stale news, official source, mobile expansion and fill-to-query');
    }
    await news.close();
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
