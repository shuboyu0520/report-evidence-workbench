'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');
const sample={name:'holdings.txt',mimeType:'text/plain',buffer:Buffer.from('Unrelated first page\fInvestment holdings\nU.S. government securities $ 2,345 $ 1,234\nCorporate securities\fOther matters')};

async function showRecord(page) {
  await page.locator('#finance-notebook > summary').click();
  await page.locator('#notebook-items summary').click();
}
async function edit(page) {
  await page.getByRole('button',{name:/记录人工复核|修改复核记录/}).click();
  return page.getByRole('dialog',{name:'人工复核记录'});
}
async function exported(page,type) {
  await page.locator('#notebook-format').selectOption(type);
  const next=page.waitForEvent('download');
  await page.locator('#notebook-export').click();
  return fs.readFile(await (await next).path(),'utf8');
}
async function run() {
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const page=await ctx.newPage(),posts=[];
    ctx.on('request',r=>{if(r.method()==='POST') posts.push(r.url());});
    await page.goto(process.argv[2]);
    await page.locator('#report-file').setInputFiles(sample);
    await page.locator('#report-question').fill('政府债券的持仓和账面金额是多少？');
    await page.locator('#report-ask').click();
    await page.getByRole('button',{name:'摘录到待核对'}).first().click();
    await page.getByRole('button',{name:'已摘录 · 待核对'}).first().waitFor();
    await showRecord(page);
    if (process.argv.includes('--baseline')) {
      assert.equal(await page.getByRole('button',{name:/记录人工复核|修改复核记录/}).count(),0);
      console.log('BASELINE saved a pending passage and reopened it; no review action or conclusion field');return;
    }
    const second=await ctx.newPage();
    await second.goto(process.argv[2]);await showRecord(second);
    const one=await edit(page),two=await edit(second);
    await one.getByLabel('复核结论').selectOption('needs_source');
    await one.getByLabel('核对说明').fill('还需要单独的政府债券类别。');
    await one.getByRole('button',{name:'保存复核记录'}).click();
    await page.getByText('人工复核 · 仍缺依据',{exact:true}).waitFor();
    await two.getByLabel('核对说明').fill('此处是另一窗口未完成的意见');
    await two.getByRole('button',{name:'保存复核记录'}).click();
    await two.getByText(/另一窗口已更新/).waitFor();
    assert.equal(await two.getByLabel('核对说明').inputValue(),'此处是另一窗口未完成的意见');
    await two.getByRole('button',{name:'取消'}).click();
    const fixed=await edit(second);
    await fixed.getByLabel('复核结论').selectOption('checked');
    await fixed.getByLabel('核对说明').fill('对照第 2 页，摘录文字与原件一致。');
    await fixed.getByRole('button',{name:'保存复核记录'}).click();
    await page.getByText('人工复核 · 已对照原文',{exact:true}).waitFor();
    await page.reload();await showRecord(page);
    assert.match(await page.locator('#notebook-count').innerText(),/1 条已人工核对/);
    const text=await exported(page,'text'), csv=await exported(page,'csv');
    for (const content of [text,csv]) {assert.ok(content.includes('已对照原文'));assert.ok(content.includes('摘录文字与原件一致'));assert.ok(content.includes('2,345'));}
    assert.ok(!csv.includes('此处是另一窗口'));
    await page.locator('#notebook-format').selectOption('print');await page.locator('#notebook-export').click();
    const paper=page.getByRole('dialog',{name:'打印核对底稿'});await paper.waitFor();
    assert.match(await paper.innerText(),/人工复核[\s\S]+摘录文字与原件一致/);
    await paper.getByRole('button',{name:'返回底稿'}).click();
    const stale=await edit(page);
    await second.getByRole('button',{name:/从底稿移除/}).click();
    await stale.getByLabel('核对说明').fill('记录已被移除');
    await stale.getByRole('button',{name:'保存复核记录'}).click();
    await stale.getByText(/已移除/).waitFor();
    await stale.getByRole('button',{name:'取消'}).click();
    assert.equal(await page.locator('#notebook-items li').count(),0);
    assert.deepEqual(posts,[]);
    console.log('PASS manual decision, conflicts, deletion, reload, source preservation, scope export in three formats and zero uploads');
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
