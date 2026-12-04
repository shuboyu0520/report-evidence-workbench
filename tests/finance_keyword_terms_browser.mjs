import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const [url,originals,out]=process.argv.slice(2);
if(!out)throw Error('Pass device page, directory of original PDFs and a QA output directory.');
const browser=await chromium.launch({channel:'msedge',headless:true});
await fs.mkdir(out,{recursive:true});
const result={engine:browser.version(),source:'normal local upload and original reader',cases:[]};
try{
  for(const [file,width,tasks] of [
    ['AU-independent-annual-175.pdf',390,[['营业总收入','Total operating revenue',60],['净利润','Profit for the period',60]]],
    ['ChinaMobile-FY2024-annual-en-HKEX.pdf',320,[['归母净利润','Equity shareholders of the Company',95],['经营现金流','Net cash generated from operating activities',99]]],
    ['Shopify-FY2024.pdf',1280,[['净利润','Net income',77]]],
    ['synthetic.txt',390,[['营业收入','Operating revenue',2]]],
  ]){
    const context=await browser.newContext({viewport:{width,height:844},hasTouch:width<500});
    try{
      const p=await context.newPage();await p.goto(url);
      const upload=file.endsWith('.pdf')?path.join(originals,file):{name:file,mimeType:'text/plain',buffer:Buffer.from('前言\fOperating revenue 12,500\f营业总收入 12500')};
      await p.locator('#report-file').setInputFiles(upload);await p.locator('#report-view-source').click();
      const reader=p.locator('#source-viewer'),key=reader.getByLabel('原文关键词');
      await reader.locator('[data-view=position]').filter({hasText:/第 1 \//}).waitFor();
      await reader.locator('.source-tools summary').click();
      if(file.startsWith('AU') || file.endsWith('.txt'))await context.setOffline(true);
      for(const [chinese,term,target] of tasks){
        await key.fill(chinese);await key.press('Enter');
        await reader.locator('[data-view=feedback]').filter({hasText:/未找到这个词/}).waitFor({timeout:90000});
        const button=reader.getByRole('button',{name:term,exact:true});
        await button.waitFor();
        const choices=await reader.locator('[data-view=term-buttons] button:visible').allTextContents();
        if(file.startsWith('AU') && chinese==='营业总收入')await p.screenshot({path:path.join(out,'coles-choices-390.png')});
        await button.focus();await p.keyboard.press('Enter');
        await reader.locator('[data-view=feedback]').filter({hasText:'查找“'+term+'”。共找到'}).waitFor();
        assert.equal(await key.inputValue(),term);
        const matches=reader.getByLabel('选择关键词匹配页');
        const pages=await matches.locator('option').evaluateAll(opts=>opts.filter(o=>o.value).map(o=>Number(o.value)));
        assert.ok(pages.includes(target));
        await matches.selectOption(String(target));
        await reader.locator('[data-view=position]').filter({hasText:'第 '+target+' /'}).waitFor();
        const quote=await reader.locator('[data-view=matched-text]').innerText();
        assert.ok(quote.toLowerCase().includes(term.toLowerCase()));
        if(file.endsWith('.pdf'))await reader.getByRole('img',{name:'原始 PDF 第 '+target+' 页',exact:true}).waitFor();
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        if(file.startsWith('AU') && chinese==='净利润'){
          await reader.locator('[data-view=save-match]').click();
          await reader.locator('[data-view=save-feedback]').filter({hasText:'待核对'}).waitFor();
          await p.screenshot({path:path.join(out,'coles-passages-390.png')});
        }
        result.cases.push({file,width,chinese,term,choices,matchPages:pages.length,physicallyOpened:target,excerptContainsTerm:true,offline:file.startsWith('AU')||file.endsWith('.txt')});
      }
      if(file.endsWith('.txt')){
        await key.fill('净利润');await key.press('Enter');
        await reader.locator('[data-view=feedback]').filter({hasText:'未找到这个词'}).waitFor();
        assert.equal(await reader.locator('[data-view=term-options]').isVisible(),false);
        await key.fill('营业总收入');await key.press('Enter');
        await reader.locator('[data-view=feedback]').filter({hasText:'共找到 1 个匹配页。'}).waitFor();
        await reader.locator('[data-view=position]').filter({hasText:'第 3 /'}).waitFor();
        result.chineseOriginalMatchedDirectly=true;
        await key.fill('Operating revenue');await key.press('Enter');
        await reader.locator('[data-view=feedback]').filter({hasText:'共找到 1 个匹配页。'}).waitFor();
        assert.equal(await reader.locator('[data-view=term-options]').isVisible(),false);
        result.absentFallback=true;result.literalEnglishUnchanged=true;
      }
      await p.keyboard.press('Escape');
      if(file.startsWith('AU'))assert.match(await p.locator('#notebook-count').innerText(),/1 条摘录 · 1 条待核对/);
      assert.equal(await p.locator('#report-answer-card').isVisible(),false);
    }finally{await context.close();}
  }
  await fs.writeFile(path.join(out,'after.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{await browser.close();}
