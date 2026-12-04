'use strict';

// Run against the served device-mode entry, with Playwright available on NODE_PATH.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

async function openPage(context, entry) {
  const page = await context.newPage();
  await page.goto(entry);
  return page;
}

async function visible(locator) { await locator.waitFor({state:'visible'}); }
async function count(page, n) {
  await visible(page.locator('#notebook-count').filter({hasText:n + ' 条摘录'}));
}
async function example(page) {
  await page.locator('#report-example').click();
  await visible(page.locator('#notebook-save'));
}
async function saveCurrent(page) {
  await page.locator('#notebook-save').click();
  await visible(page.getByRole('button', {name:'已加入底稿'}));
}
async function ask(page, value) {
  await page.locator('#report-question').fill(value);
  await page.locator('#report-ask').click();
  await visible(page.locator('#report-answer-card'));
}
async function exported(page) {
  const download = page.waitForEvent('download');
  await page.locator('#notebook-export').click();
  const file = await download;
  assert.equal(file.suggestedFilename(), '财报核对底稿.txt');
  return fs.readFile(await file.path(), 'utf8');
}

async function main() {
  const entry = process.argv[2];
  if (!entry) throw Error('Pass a served device-mode evidence-review.html URL.');
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_BIN});
  try {
    const context = await browser.newContext({viewport:{width:390,height:820},serviceWorkers:'block'});
    await context.route('https://raw.githubusercontent.com/**', route => route.abort());
    const page = await openPage(context, entry);
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    await page.locator('#finance-notebook > summary').click();
    await count(page, 0);
    assert.equal(await page.locator('#notebook-export').isVisible(), false);
    await example(page);
    await saveCurrent(page);
    await count(page, 1);
    await page.locator('#notebook-open').click();
    assert.equal(await page.locator('#finance-notebook').getAttribute('open'), '');
    await ask(page, 'Alphabet 2024 年合并营业收入是多少？');
    await visible(page.getByRole('button', {name:'已加入底稿'}));
    assert.equal(await page.locator('#notebook-save').isDisabled(), true);
    await page.locator('#report-question').fill('换题后不能加入旧答案');
    assert.equal(await page.locator('#notebook-save').isVisible(), false);
    await ask(page, 'Alphabet 2024 年第四季度营收是多少？');
    assert.equal(await page.locator('#notebook-save').isVisible(), false);
    await count(page, 1);

    const privateDocument = '内部附录未被引用的备注_SENTINEL\n\f\n口径：合并\n期间：年度\n单位：万元\n币种：CNY\n项目 | 2023 年度\n营业收入 | 9';
    await page.locator('#report-file').setInputFiles({name:'核对用.txt',mimeType:'text/plain',buffer:Buffer.from(privateDocument)});
    assert.equal(await page.locator('#notebook-save').isVisible(), false);
    await ask(page, '2023 年合并营业收入是多少？');
    await saveCurrent(page);
    await count(page, 2);
    const openedNote = page.locator('#notebook-items li').last();
    await openedNote.locator('summary').click();
    assert.match(await openedNote.locator('pre').innerText(), /核对用.txt[\s\S]*9 万元/);
    const text = await exported(page);
    assert.match(text, /共 2 条摘录/);
    assert.match(text, /第 1 条[\s\S]*350,018[\s\S]*#page=5[\s\S]*第 2 条/);
    assert.match(text, /第 2 条[\s\S]*核对用.txt[\s\S]*原文第 \d+ 页/);
    assert.doesNotMatch(text, /blob:|SENTINEL/);
    await page.locator('#notebook-format').selectOption('csv');
    const tableDownload=page.waitForEvent('download');
    await page.locator('#notebook-export').click();
    const table=await tableDownload;
    assert.equal(table.suggestedFilename(),'财报核对底稿.csv');
    const data=await fs.readFile(await table.path(),'utf8');
    assert.ok(data.startsWith('\uFEFF"资料","问题","查证状态"'));
    assert.ok(data.includes('"营业收入","350018","百万美元","USD"'));
    assert.ok(data.includes('"营业收入","9","万元","CNY"'));
    assert.doesNotMatch(data,/blob:|SENTINEL/);
    await page.locator('#notebook-format').selectOption('text');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    if (process.env.FINANCE_QA_DIR) {
      await page.locator('#finance-notebook').screenshot({path:path.join(process.env.FINANCE_QA_DIR, 'finance-notebook-mobile.png')});
    }

    await page.reload();
    await page.locator('#finance-notebook > summary').click();
    await count(page, 2);
    const other = await openPage(context, entry);
    await other.locator('#finance-notebook > summary').click();
    await count(other, 2);
    await page.locator('#notebook-items li').last().getByRole('button').click();
    await count(other, 1);
    await page.locator('#notebook-items li').first().getByRole('button').click();
    await count(page, 0);
    await visible(page.locator('#notebook-empty'));
    await count(other, 0);
    await Promise.all([example(other), example(page)]);
    // A live click in the second tab may already be disabled by the first tab's notification.
    await Promise.all([other, page].map(tab => tab.locator('#notebook-save').evaluate(button => button.click())));
    await count(page, 1);
    await count(other, 1);
    assert.equal(await other.locator('#notebook-items li').count(), 1);
    await page.evaluate(() => {
      const add = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function(...args) {
        if (this.name === 'excerpts') { this.transaction.abort(); return; }
        return add.apply(this, args);
      };
    });
    await ask(page, 'Alphabet 2023 年净利润是多少？');
    await page.locator('#notebook-save').click();
    await visible(page.locator('#notebook-save-help').filter({hasText:'未能保存'}));
    await count(page, 1);
    assert.match(await exported(page), /共 1 条摘录/);
    assert.deepEqual(failures, []);
    await context.close();

    const restricted = await browser.newContext({serviceWorkers:'block'});
    await restricted.route('https://raw.githubusercontent.com/**', route => route.abort());
    await restricted.addInitScript(() => Object.defineProperty(window, 'indexedDB', {get:() => undefined}));
    const temp = await openPage(restricted, entry);
    await example(temp);
    await saveCurrent(temp);
    await temp.locator('#notebook-open').click();
    await count(temp, 1);
    assert.match(await temp.locator('#notebook-privacy').innerText(), /离开前请导出/);
    assert.match(await exported(temp), /350,018/);
    await temp.reload();
    await count(temp, 0);
    await restricted.close();
    console.log('PASS current result, evidence gate, two reports, privacy, export, reload, dedupe, cross-tab remove and temporary storage');
  } finally { await browser.close(); }
}
main().catch(error => {console.error(error); process.exitCode = 1;});
