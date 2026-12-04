'use strict';
// Pass a local docs directory and an optional screenshot directory.
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium,firefox,webkit}=require('playwright');
const {origin}=require('../scripts/measure_product_startup.cjs');

async function main(){
  const [docs,shots]=process.argv.slice(2);
  const engine=({firefox,webkit})[process.env.TEST_BROWSER]||chromium;
  const browser=await engine.launch(engine===chromium?{channel:'msedge',headless:true}:{headless:true});
  const server=await origin(docs,false);
  const url=server.address+'splitagent.html';
  const book=async()=>{
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const page=await context.newPage();await page.goto(url);
    await page.locator('#add-first-member').waitFor();
    return page;
  };
  const focused=async(page,id)=>{
    try{await page.waitForFunction(id=>document.activeElement.id===id,id,{timeout:5000});}
    catch{throw Error('Expected focus '+id+', got '+await page.evaluate(()=>document.activeElement.id+'; open dialog '+document.querySelector('dialog[open]')?.id));}
  };
  const shot=async(page,name)=>{if(shots)await page.screenshot({path:path.join(shots,name+'.png')});};
  const sample='**/studio/itemized-receipt-example.png';
  try {
    const page=await book(),by=id=>page.locator('#'+id);
    const requests=[];
    page.on('request',request=>{if(new URL(request.url()).pathname.endsWith('/itemized-receipt-example.png'))requests.push(request.url());});
    await by('open-receipt').click();await shot(page,'receipt-entry-after');
    await by('try-receipt-example').focus();await page.keyboard.press('Enter');
    await page.evaluate(()=>document.getElementById('try-receipt-example').click());
    await page.waitForFunction(()=>document.querySelector('#cancel-receipt-scan').hidden && document.querySelector('#receipt-amount').textContent.includes('120.00'),null,{timeout:120000});
    assert.equal(requests.length,1);await focused(page,'receipt-amount');
    assert.match(await by('receipt-item-list').innerText(),/青椒炒肉/);
    assert.equal(await by('ledger').locator('.ledger-entry').count(),0);
    await by('receipt-to-draft').click();await focused(page,'draft-members');await shot(page,'empty-draft-after');
    assert.equal(await by('payer').isDisabled(),true);assert.equal(await by('confirm').isDisabled(),true);
    assert.match(await by('draft-hint').innerText(),/添加.*草稿/);
    await page.keyboard.press('Enter');await focused(page,'member-name');
    await page.keyboard.press('Escape');await focused(page,'draft-members');
    await page.keyboard.press('Enter');await focused(page,'member-name');
    assert.equal(await by('member-list').locator('.roster-row').count(),0);
    for(const name of ['垫付人','同行人']){
      await by('member-name').fill(name);await by('member-name').press('Enter');
      await by('member-list').getByText(name,{exact:true}).waitFor();
    }
    await by('close-members').focus();await page.keyboard.press('Enter');await focused(page,'payer');
    assert.equal(await by('amount').inputValue(),'120.00');
    assert.match(await by('draft-hint').innerText(),/示例小票/);
    await by('payer').selectOption({label:'垫付人'});
    for(const row of await by('item-rows').locator('.item-row').all())await row.getByRole('button',{name:'选全组'}).click();
    await by('confirm').click();await by('open-statement').click();
    await by('statement-recipient').selectOption({label:'同行人'});
    const result=await by('statement-text').inputValue();for(const expected of ['建议付给 垫付人','CNY 60.00','CNY 45.00','CNY 15.00'])assert.ok(result.includes(expected));
    await by('preview-statement-image').click();await by('save-statement-image').waitFor();
    if(shots){const next=page.waitForEvent('download');await by('save-statement-image').click();await (await next).saveAs(path.join(shots,'friend-statement-after.png'));}
    await page.context().close();

    const own=await book();const ownBy=id=>own.locator('#'+id);
    await ownBy('expense-text').fill('我自己的晚餐草稿');await ownBy('open-receipt').click();
    assert.equal(await ownBy('try-receipt-example').isVisible(),false);await ownBy('close-receipt').click();
    assert.equal(await ownBy('expense-text').inputValue(),'我自己的晚餐草稿');
    await ownBy('expense-text').fill('');await ownBy('manual').click();
    await ownBy('description').fill('自带小票');await ownBy('amount').fill('88.17');
    await ownBy('draft-receipt').click();assert.equal(await ownBy('try-receipt-example').isVisible(),false);
    await ownBy('close-receipt').click();assert.equal(await ownBy('description').inputValue(),'自带小票');
    assert.equal(await ownBy('amount').inputValue(),'88.17');await own.context().close();

    const failure=await book(),fb=id=>failure.locator('#'+id);
    await failure.route(sample,r=>r.fulfill({status:503,body:'unavailable'}));
    await fb('open-receipt').click();await fb('try-receipt-example').click();
    await fb('receipt-status').filter({hasText:'示例小票暂时无法打开'}).waitFor();
    assert.equal(await fb('receipt-to-draft').isDisabled(),true);
    await failure.unroute(sample);await failure.route('**/studio/vendor/ocr/tesseract.min.js',r=>r.abort());
    await fb('try-receipt-example').click();
    await failure.locator('#receipt-status.error').filter({hasText:'粘贴票面文字'}).waitFor();
    await fb('receipt-text').fill('Personal food\nTOTAL CNY 88.17');await fb('receipt-to-draft').click();
    assert.equal(await fb('amount').inputValue(),'88.17');
    assert.equal(await fb('draft-evidence').locator('img').count(),0);await failure.context().close();

    const race=await book(),rb=id=>race.locator('#'+id);
    let release,observed;
    const started=new Promise(resolve=>{observed=resolve;});
    await race.route(sample,async route=>{
      observed();await new Promise(resolve=>{release=resolve;});
      await route.fulfill({path:path.join(docs,'studio/itemized-receipt-example.png')}).catch(()=>{});
    });
    await rb('open-receipt').click();await rb('try-receipt-example').click();await started;
    await rb('receipt-text').fill('Own receipt\nTOTAL CNY 31.12');release();
    await rb('receipt-to-draft').click();assert.equal(await rb('amount').inputValue(),'31.12');
    await rb('save-draft').click();await rb('saved-strip').waitFor();await race.context().close();

    const switching=await book(),sb=id=>switching.locator('#'+id);
    let releaseOld,received;
    const inFlight=new Promise(resolve=>{received=resolve;});
    await switching.route(sample,async route=>{
      received();await new Promise(resolve=>{releaseOld=resolve;});
      await route.fulfill({path:path.join(docs,'studio/itemized-receipt-example.png')}).catch(()=>{});
    });
    await sb('open-receipt').click();await sb('try-receipt-example').click();await inFlight;
    await sb('close-receipt').click();await sb('open-activities').click();
    await sb('activity-name').fill('另一次行程');await switching.locator('#create-activity button').click();
    await sb('wallet-title').filter({hasText:'另一次行程'}).waitFor();
    releaseOld();await sb('open-receipt').click();assert.equal(await sb('receipt-text').inputValue(),'');
    assert.equal(await sb('receipt-to-draft').isDisabled(),true);await sb('close-receipt').click();
    assert.equal(await sb('ledger').locator('.ledger-entry').count(),0);await switching.context().close();
    console.log('PASS single real OCR, keyboard focus and mobile roster recovery, own draft protection, fetch/OCR failures, stale sample and activity separation.');
  }finally{await browser.close();await server.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
