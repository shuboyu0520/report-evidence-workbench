'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium,firefox,webkit}=require('playwright');

function notes() {
  const entries=[];
  for (let i=0;i<68;i++) {
    const source=i<61?'年度报告 A':'公司 B 私用资料';
    const item={source,question:'待查项目 '+i,note:source+' 摘录 '+i,kind:'passage',citations:[{page:i+1,quote:'合并报表附注 '+i}]};
    if (i%4===0 || i%4===1) item.review={outcome:i%4===0?'仍缺依据':'已对照原文',comment:'核对说明 '+i,revision:1,updatedAt:'2026-12-01T12:00:00Z'};
    entries.push(item);
  }
  return Buffer.from(JSON.stringify({format:'finance-evidence-notebook',version:1,entries}));
}
async function run() {
  const engine=({firefox,webkit})[process.env.QA_ENGINE] || chromium;
  const browser=await engine.launch({executablePath:engine===chromium ? process.env.CHROME_BIN : undefined,headless:true});
  try {
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:320,height:710}});
    await page.goto(process.argv[2]);
    await page.locator('#finance-notebook > summary').click();
    await page.locator('#notebook-import').setInputFiles({name:'工作底稿.json',mimeType:'application/json',buffer:notes()});
    await page.locator('#notebook-import-confirm').click();
    await page.locator('#notebook-import-status').getByText(/已添加 68 条/).waitFor();
    const rows=page.locator('#notebook-items > li'),scope=page.locator('#notebook-scope');
    const sourceA=await scope.locator('option').filter({hasText:'年度报告 A'}).getAttribute('value');
    if (process.env.WORKLIST_BASELINE==='1') {
      assert.equal(await rows.count(),68);
      assert.equal(await page.locator('#notebook-review-filter').count(),0);
      console.log('Baseline: all 68 rows rendered at once; the 16 items missing evidence in A could not be exported on their own.');
      return;
    }
    assert.equal(await rows.count(),20);
    await page.locator('#notebook-next').click();
    assert.match(await rows.first().innerText(),/待查项目 20/);
    assert.equal(await rows.first().locator('summary').evaluate(s=>s===document.activeElement),true);
    await scope.selectOption(sourceA);
    const filter=page.locator('#notebook-review-filter'), exported=page.locator('#notebook-export');
    await filter.selectOption('pending');
    assert.equal(await rows.count(),20);
    assert.match(await exported.innerText(),/全部匹配的 30 条/);
    await page.locator('#notebook-next').click();
    assert.equal(await rows.count(),10);
    await page.locator('#notebook-format').selectOption('backup');
    let saved=page.waitForEvent('download');await exported.click();
    const parsed=JSON.parse(await fs.readFile(await (await saved).path(),'utf8'));
    assert.equal(parsed.entries.length,30);
    assert.ok(parsed.entries.every(e=>e.source==='年度报告 A' && !e.review));
    await filter.selectOption('needs_source');
    assert.equal(await rows.count(),16);
    await rows.first().locator('summary').click();
    await rows.first().getByRole('button',{name:'修改复核记录'}).click();
    await page.locator('#review-decision').selectOption('checked');
    await page.locator('#review-comment').fill('已对照原表，记录移入已核对。');
    await page.locator('#review-submit').click();
    await page.locator('#notebook-status').filter({hasText:'人工复核记录已保存'}).waitFor();
    assert.equal(await rows.count(),15);
    await filter.selectOption('checked');
    assert.equal(await rows.count(),16);
    await page.locator('#notebook-format').selectOption('text');
    saved=page.waitForEvent('download');await exported.click();
    const file=await fs.readFile(await (await saved).path(),'utf8');
    assert.match(file,/共 16 条摘录/);assert.match(file,/已对照原表/);
    assert.doesNotMatch(file,/公司 B 私用资料|仍缺依据/);
    await page.locator('#report-example').click();
    await page.locator('#notebook-save').click();await page.locator('#notebook-open').click();
    const active=page.locator('#notebook-items details[open] > summary');
    await active.filter({hasText:'Alphabet'}).waitFor();
    await page.waitForFunction(()=>document.activeElement?.matches('#notebook-items summary'));
    assert.match(await scope.locator('option:checked').innerText(),/Alphabet/i);assert.equal(await filter.inputValue(),'');
    await scope.selectOption('');
    await page.locator('#notebook-open').click();
    assert.match(await page.locator('#notebook-page').innerText(),/4 \/ 4/);
    const exact=page.locator('#notebook-items li').filter({has:page.locator('summary strong',{hasText:'Alphabet'})});
    await exact.getByRole('button',{name:/从底稿移除/}).click();
    await page.locator('#notebook-undo').click();
    await active.filter({hasText:'Alphabet'}).waitFor();
    assert.match(await page.locator('#notebook-count').innerText(),/^69 条/);
    assert.equal(await page.locator('#notebook-undo').isVisible(),false);
    await scope.selectOption(sourceA);
    await filter.selectOption('needs_source');
    const target=rows.first(),original=await target.locator('summary strong').innerText();
    await target.getByRole('button',{name:/从底稿移除/}).click();
    await page.locator('#notebook-undo').waitFor();
    // Simulate a colleague restoring the same excerpt with a newer decision during the undo window.
    const incoming=JSON.parse(notes());
    const newest=incoming.entries.find(item=>item.question===original);
    newest.review={...newest.review,outcome:'已对照原文',comment:'另一窗口后来的意见',revision:2};
    incoming.entries=[newest];
    await page.locator('#notebook-import').setInputFiles({name:'同事的核对.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(incoming))});
    await page.locator('#notebook-import-confirm').click();
    await page.locator('#notebook-import-status').filter({hasText:/已添加 1 条/}).waitFor();
    await page.locator('#notebook-undo').click();
    await page.locator('#notebook-items details[open]').getByText('另一窗口后来的意见',{exact:true}).waitFor();
    assert.match(await page.locator('#notebook-count').innerText(),/^69 条/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    console.log('69 records; 20 per page; export of all 30 pending across pages; decision moves 1 between 16 missing/15 checked; scoped TXT/JSON exclude the other issuer; View saved result found the exact note on page 4 at 320 px; undo restores a note and preserves newer review without duplication.');
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
