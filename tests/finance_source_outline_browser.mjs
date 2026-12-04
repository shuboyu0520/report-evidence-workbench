import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const [entry,documents,noBookmarks,output]=process.argv.slice(2);
if (!output) throw Error('Pass entry URL, source PDF directory, text PDF without bookmarks and output directory.');
const browser=await chromium.launch({channel:'msedge',headless:true});
const result={version:browser.version(),cases:[]};
await fs.mkdir(output,{recursive:true});
try {
  for (const [file,keyword,pageNo,total,width] of [
    ['MTR-FY2024-HK-holdout.pdf','利润表',182,43,390],
    ['ChinaMobile-FY2024-annual-en-HKEX.pdf','利润相关',94,25,320],
    ['Xiaomi-FY2024-English.pdf','利润表',230,19,1280],
  ]) {
    const context=await browser.newContext({viewport:{width,height:844},hasTouch:width<500});
    try {
      const page=await context.newPage(),reader=page.locator('#source-viewer');
      await page.goto(entry);await page.locator('#report-file').setInputFiles(path.join(documents,file));
      await page.locator('#report-view-source').click();await reader.locator('canvas[role=img]').waitFor();
      const tools=reader.locator('.source-tools summary');
      await tools.filter({hasText:'目录'}).waitFor();await tools.focus();await page.keyboard.press('Enter');
      const select=reader.getByLabel('原件目录'),button=reader.getByRole('button',{name:'打开章节'});
      assert.equal(await select.locator('optgroup option').count(),total);
      assert.equal(await select.locator('optgroup').first().getAttribute('label'),'财务报表与附注');
      assert.ok(await select.locator('optgroup').nth(1).locator('option').count()>0);
      const choice=select.locator('option').filter({hasText:keyword}).first(),label=await choice.innerText();
      assert.equal(await choice.getAttribute('value'),String(pageNo));
      await select.focus();
      if (width===390) {
        await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');
        assert.equal(await select.inputValue(),String(pageNo));
      } else await select.selectOption({label});
      assert.match(await reader.locator('[data-view=position]').innerText(),/第 1 \//);
      await page.keyboard.press('Tab');assert.equal(await button.evaluate(node=>document.activeElement===node),true);
      await page.screenshot({path:path.join(output,file+'.choices.png')});
      await page.keyboard.press('Enter');await reader.getByRole('img',{name:'原始 PDF 第 '+pageNo+' 页',exact:true}).waitFor();
      assert.equal(await reader.locator('[data-view=body]').evaluate(node=>document.activeElement===node),true);
      assert.equal(await reader.locator('.source-tools').evaluate(node=>node.open),false);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await page.screenshot({path:path.join(output,file+'.opened.png')});
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#report-view-source').evaluate(node=>document.activeElement===node),true);
      assert.match(await page.locator('#notebook-count').innerText(),/0 条/);
      assert.equal(await page.locator('#report-answer-card').isVisible(),false);
      result.cases.push({file,width,total,selected:label,opened:pageNo});
    } finally {await context.close();}
  }
  const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage();
  try {
    await page.goto(entry);await page.locator('#report-file').setInputFiles(noBookmarks);
    await page.locator('#report-view-source').click();
    const reader=page.locator('#source-viewer');await reader.locator('canvas[role=img]').waitFor();
    await reader.locator('.source-tools summary').click();
    assert.equal(await reader.getByLabel('原件目录').isVisible(),false);
    await reader.getByLabel('原文关键词').fill('manual recovery');await reader.locator('[data-view=search-form] button').click();
    await reader.getByRole('img',{name:'原始 PDF 第 2 页',exact:true}).waitFor();
    assert.equal(await reader.getByLabel('原件目录').isVisible(),false);
    result.noBookmarks={outlineVisible:false,searchOpenedPage:2};
  } finally {await context.close();}
  console.log(JSON.stringify(result,null,2));
  await fs.writeFile(path.join(output,'outline-browser.json'),JSON.stringify(result,null,2));
} finally {await browser.close();}
