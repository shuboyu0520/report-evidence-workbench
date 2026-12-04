'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');

async function run(url) {
  if(!url) throw Error('Pass a locally served splitagent.html URL.');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  const viewport={width:390,height:844};
  const page=await browser.newPage({viewport,serviceWorkers:'block',acceptDownloads:true});
  const by=id=>page.locator('#'+id);
  const ticket='Test Cafe\nNoodles 24.00\nJuice 16.00\nService charge 4.00\nDiscount -2.00\nSales Tax 1.01\nTOTAL USD 43.01';
  try {
    await page.goto(url);await by('add-first-member').click();
    for(const name of ['旅客甲','旅客乙']) {
      await by('member-name').fill(name);await by('add-member').click();
      await by('member-list').getByText(name,{exact:true}).waitFor();
    }
    await by('close-members').click();
    await by('open-receipt').click();await by('receipt-text').fill(ticket);
    assert.equal(await by('use-receipt-adjustments').isChecked(),false);
    assert.equal(await by('receipt-item-list').locator('li').count(),2);
    assert.equal(await by('receipt-adjustment-list').locator('li').count(),3);
    assert.match(await by('receipt-gap').textContent(),/商品明细 USD 40.00，实付 USD 43.01，明细少 USD 3.01/);
    await page.setViewportSize({width:320,height:667});
    assert.equal(await by('receipt-dialog').evaluate(e=>e.scrollWidth<=e.clientWidth),true);
    await page.setViewportSize(viewport);
    if(process.env.SPLIT_QA_DIR) await by('receipt-dialog').screenshot({path:path.join(process.env.SPLIT_QA_DIR,'receipt-adjustments-review.png')});
    await by('receipt-to-draft').click();
    const rows=by('item-rows').locator('.item-row');
    assert.equal(await rows.count(),2);
    await by('payer').selectOption({label:'旅客甲'});
    for(const row of await rows.all()) await row.getByRole('button',{name:'选全组'}).click();
    assert.match(await by('item-reconciliation').textContent(),/还差 3.01/);
    assert.equal(await by('confirm').isDisabled(),true);
    await by('discard').click();
    await by('open-receipt').click();await by('receipt-text').fill(ticket);
    await by('use-receipt-adjustments').check();
    await by('receipt-text').fill(ticket.replace('43.01','43.02'));
    assert.equal(await by('receipt-adjustments').isVisible(),false);
    await by('receipt-text').fill(ticket);
    assert.equal(await by('use-receipt-adjustments').isChecked(),false);
    await by('use-receipt-adjustments').check();
    await by('receipt-to-draft').click();
    assert.equal(await rows.count(),5);
    assert.equal(await rows.locator('input:checked').count(),0);
    await by('payer').selectOption({label:'旅客甲'});
    assert.equal(await by('confirm').isDisabled(),true);
    for(const [i,row] of (await rows.all()).entries()) {
      if(i===1 || i===3) await row.getByRole('checkbox',{name:'旅客乙'}).check();
      else await row.getByRole('button',{name:'选全组'}).click();
    }
    assert.equal(await rows.nth(3).locator('.item-amount').inputValue(),'-2.00');
    assert.match(await by('item-reconciliation').textContent(),/与实付总额一致/);
    assert.match(await by('allocation').innerText(),/14.51/);
    assert.match(await by('allocation').innerText(),/28.50/);
    await rows.nth(4).locator('.item-amount').fill('1.00');
    assert.match(await by('item-reconciliation').textContent(),/还差 0.01/);
    assert.equal(await by('confirm').isDisabled(),true);
    await rows.nth(4).locator('.item-amount').fill('1.01');
    await by('confirm').click();await by('ledger').getByText('Test Cafe',{exact:true}).waitFor();
    const ledger=await by('ledger').textContent();
    assert.match(ledger,/Discount/);assert.match(ledger,/-2.00/);
    await by('open-statement').click();
    await by('statement-recipient').selectOption({label:'旅客乙'});
    const own=await by('statement-text').inputValue();
    for(const section of ['Service charge','Discount','Sales Tax','USD -2.00','USD 28.50']) assert.ok(own.includes(section),section);
    const started=page.waitForEvent('download');await by('download-statement').click();
    assert.equal((await fs.readFile(await (await started).path(),'utf8')).replace(/^\uFEFF/,''),own);
    await by('close-statement').click();
    await by('open-backup').click();
    const saving=page.waitForEvent('download');await by('save-backup').click();
    const bytes=await fs.readFile(await (await saving).path());
    const stored=JSON.parse(bytes).entries[0];
    assert.equal(stored.amount,'43.01');assert.equal(stored.items[3].amount,'-2.00');
    assert.equal(stored.items[3].people.length,1);assert.equal(stored.items[4].people.length,2);
    const restored=await browser.newPage({viewport,serviceWorkers:'block'});
    await restored.goto(url);await restored.locator('#open-backup').click();
    await restored.locator('#backup-file').setInputFiles({name:'test.json',mimeType:'application/json',buffer:bytes});
    await restored.locator('#restore-backup').click();
    await restored.locator('#close-backup').click();
    await restored.locator('#currency-view').selectOption('USD');
    await restored.locator('#ledger').getByText('Test Cafe',{exact:true}).waitFor();
    await restored.locator('#open-statement').click();
    await restored.locator('#statement-recipient').selectOption({label:'旅客乙'});
    assert.equal(await restored.locator('#statement-text').inputValue(),own);
    console.log('PASS printed USD 3.01 gap, opt-in consent reset, no assigned diners by default, one-cent block, USD 14.51/28.50, signed discount, personal export and JSON backup round trip');
  } finally {await browser.close();}
}
run(process.argv[2]).catch(error=>{console.error(error);process.exitCode=1;});
