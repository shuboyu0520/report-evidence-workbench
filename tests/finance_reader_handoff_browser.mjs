import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const [url,file,out]=process.argv.slice(2);
if(!out)throw Error('Pass workbench URL, Wesfarmers FY2024 original and output directory.');
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
await fs.mkdir(out,{recursive:true});
const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,acceptDownloads:true});
const page=await context.newPage(),observation={browser:browser.version(),viewport:[390,844],questions:[],searches:[],failures:[]};
page.on('pageerror',error=>observation.failures.push(String(error)));
try {
  await page.goto(url);
  await page.locator('#report-file').setInputFiles(file);
  for (const q of ['公司 2024 财年的合并营业收入是多少？','公司 2024 财年的合并净利润是多少？']){
    await page.locator('#report-question').fill(q);await page.locator('#report-ask').tap();
    await page.locator('.answer-state').waitFor({timeout:120000});
    const answer=await page.locator('.answer-text').innerText();
    assert.match(answer,/没有定位/);
    observation.questions.push({q,answer,refs:await page.locator('.citation-heading a').allInnerTexts()});
  }
  await page.evaluate(()=>navigator.serviceWorker.ready);await page.waitForFunction(()=>navigator.serviceWorker.controller);
  await context.setOffline(true);assert.equal(await page.evaluate(()=>navigator.onLine),false);
  const reader=page.locator('#source-viewer'),v=name=>reader.locator('[data-view="'+name+'"]');
  await page.locator('#report-find-source').tap();
  await v('position').filter({hasText:'第 1 /'}).waitFor();
  observation.bookmarks=await v('chapter').locator('option[value]:not([value=""])').count();
  for (const [chinese,term,target,required,snap] of [
    ['营业收入','Revenue',133,/Consolidated 2024 2023 Note \$m \$m Revenue 1 44,189 43,550/,'revenue'],
    ['集团净利润','Profit for the year',133,/Profit for the year attributable to equity holders of the parent 2,557 2,465/,'group'],
    ['归母净利润','Equity holders of the parent',133,/attributable to equity holders of the parent 2,557 2,465/,'owners'],
    ['报告币种及单位','Rounded to the nearest',138,/presented in Australian dollars with all values rounded to the nearest million dollars/i,'currency']]){
    await v('keyword').fill(chinese);await v('keyword').press('Enter');
    await v('feedback').filter({hasText:'未找到这个词'}).waitFor();
    const choices=await v('term-buttons').locator('button:visible').allTextContents();
    await reader.getByRole('button',{name:term,exact:true}).tap();
    await v('feedback').filter({hasText:'查找“'+term+'”。共找到'}).waitFor();
    const firstPage=Number((await v('position').innerText()).match(/第\s*(\d+)/)[1]);
    const options=await v('matches').locator('option').evaluateAll(options=>options.filter(o=>o.value).map(o=>({page:+o.value,label:o.textContent,group:o.parentElement.tagName==='OPTGROUP'?o.parentElement.label:''})));
    assert.ok(options.some(x=>x.page===target),'Target absent '+term);
    if(firstPage!==target)await v('matches').selectOption(String(target));
    await v('position').filter({hasText:'第 '+target+' /'}).waitFor();
    await reader.getByRole('img',{name:'原始 PDF 第 '+target+' 页'}).waitFor();
    const quote=await v('matched-text').innerText();
    assert.match(quote,required);
    // The two profit wordings refer to the same published ownership row.
    if(snap!=='group'){
      await v('save-match').tap();
      await v('save-feedback').filter({hasText:'待核对'}).waitFor();
    }
    observation.searches.push({chinese,term,choices,hitCount:options.length,firstPage,target,matchingOption:options.find(x=>x.page===target),position:options.findIndex(x=>x.page===target)+1,quote,offline:!await page.evaluate(()=>navigator.onLine),saved:snap!=='group'});
    if(snap!=='group')await page.screenshot({path:path.join(out,snap+'-390.png')});
  }
  await reader.getByRole('button',{name:'关闭',exact:true}).tap();
  await page.locator('#finance-notebook > summary').tap();
  assert.match(await page.locator('#notebook-count').innerText(),/3 条摘录 · 3 条待核对/);
  await page.screenshot({path:path.join(out,'handoff-390.png')});
  const download=page.waitForEvent('download');await page.locator('#notebook-export').tap();
  const artifact=await download;const saved=path.join(out,'handoff.txt');await artifact.saveAs(saved);
  const fileText=await fs.readFile(saved,'utf8');
  for(const text of ['44,189','2,557','Australian dollars','Wesfarmers','133','138'])assert.ok(fileText.includes(text),'Missing '+text);
  for(const term of ['Revenue','Equity holders of the parent','Rounded to the nearest'])assert.ok(fileText.includes('问题：全文查找“'+term+'”'));
  assert.ok(!fileText.includes('问题：公司 2024 财年的合并净利润是多少？'));
  assert.equal(/人工复核 · 已对照原文/.test(fileText),false);
  observation.export={file:artifact.suggestedFilename(),count:await page.locator('#notebook-count').innerText(),utf8Bytes:Buffer.byteLength(fileText)};
  await page.locator('#notebook-format').selectOption('backup');
  const backupEvent=page.waitForEvent('download');await page.locator('#notebook-export').tap();
  const backup=await backupEvent,backupFile=path.join(out,'handoff.json');
  await backup.saveAs(backupFile);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('#notebook-count').filter({hasText:'3 条摘录'}).waitFor();
  observation.offlineReloadCount=await page.locator('#notebook-count').innerText();
  const recipient=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});
  try{
    const fresh=await recipient.newPage();await fresh.goto(url);
    await fresh.evaluate(()=>navigator.serviceWorker.ready);await fresh.waitForFunction(()=>navigator.serviceWorker.controller);
    await recipient.setOffline(true);
    await fresh.locator('#finance-notebook > summary').tap();
    assert.match(await fresh.locator('#notebook-count').innerText(),/^0 条摘录/);
    await fresh.locator('#notebook-import').setInputFiles(backupFile);
    await fresh.locator('#notebook-import-confirm').tap();
    await fresh.locator('#notebook-import-status').filter({hasText:'已添加 3 条摘录'}).waitFor();
    const count=await fresh.locator('#notebook-count').innerText();
    assert.match(count,/3 条摘录 · 3 条待核对/);
    const titles=await fresh.locator('#notebook-items details > summary').allTextContents();
    for(const term of ['Revenue','Equity holders of the parent','Rounded to the nearest'])assert.ok(titles.some(title=>title.includes(term)));
    observation.recipient={offline:!await fresh.evaluate(()=>navigator.onLine),count,titles,backupBytes:(await fs.stat(backupFile)).size};
    await fresh.screenshot({path:path.join(out,'recipient-390.png')});
  }finally{await recipient.close();}
  assert.deepEqual(observation.failures,[]);
}finally{
  await fs.writeFile(path.join(out,'after.json'),JSON.stringify(observation,null,2));
  await browser.close();
}
