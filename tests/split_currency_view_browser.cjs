'use strict';
const assert = require('node:assert/strict');
const {chromium,firefox,webkit} = require('playwright');

async function ready(page) {
  await page.waitForFunction(() => document.querySelector('#manage-members')?.disabled === false);
}
async function seed(page, entries) {
  await page.evaluate(async rows => {
    const a = await SplitDevice.saveMember(null, {name:'垫付人'});
    const b = await SplitDevice.saveMember(null, {name:'同行人'});
    for (const {unit, fx, voided, name} of rows) {
      const id = crypto.randomUUID();
      const data = {description:name, amount:'18.00', currency:unit, payer:a.id, people:[a.id,b.id], split_mode:'equal', split_values:{}};
      if (fx) data.fx = {currency:fx, rate:'0.5', source:'manual', date:null};
      const entry = await SplitDevice.saveEntry(id, data);
      if (voided) await SplitDevice.setExpenseStatus(id, entry.version, 'void');
    }
  }, entries);
  await page.reload();
  await ready(page);
}
async function run() {
  const [deviceUrl,serviceUrl] = process.argv.slice(2);
  const baseline = process.env.CURRENCY_BASELINE === '1';
  const engine=({firefox,webkit})[process.env.QA_ENGINE] || chromium;
  const browser=await engine.launch({executablePath:engine===chromium ? process.env.CHROME_BIN : undefined,headless:true});
  try {
    const context = await browser.newContext({viewport:{width:320,height:700},serviceWorkers:'block'});
    const page = await context.newPage();
    await page.goto(deviceUrl);
    await ready(page);
    const unit = page.locator('#currency-view');
    await seed(page,[{unit:'AUD',voided:true,name:'作废的车票'},{unit:'CNY',name:'博物馆门票'}]);
    if (baseline) {
      assert.equal(await unit.inputValue(),'AUD');
      assert.equal(await page.locator('#ledger details').count(),0);
      console.log('Baseline: reload selected AUD, hiding the only active expense (CNY 18.00).');
      return;
    }
    assert.equal(await unit.inputValue(),'CNY');
    assert.match(await page.locator('#total').innerText(),/CNY\s*18.00/);
    assert.match(await page.locator('#settlement').innerText(),/9.00/);
    await unit.selectOption('USD');
    await page.reload(); await ready(page);
    assert.equal(await unit.inputValue(),'USD');
    const shortcut=page.locator('#ledger-currency-hint').getByRole('button',{name:'查看 CNY 账目'});
    await shortcut.focus(); await page.keyboard.press('Enter');
    assert.equal(await unit.inputValue(),'CNY');
    assert.match(await page.locator('#ledger').innerText(),/博物馆门票/);
    assert.equal(await unit.evaluate(el=>el===document.activeElement),true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const mainUrl=page.url();
    await page.locator('#open-activities').click();
    await page.locator('#activity-name').fill('另一份账本');
    await page.locator('#create-activity button').click();
    await page.waitForURL(url=>url.href!==mainUrl); await ready(page);
    assert.equal(await unit.inputValue(),'AUD');
    await seed(page,[{unit:'AUD',fx:'USD',name:'换算的车票'}]);
    assert.equal(await unit.inputValue(),'USD');
    assert.match(await page.locator('#total').innerText(),/USD\s*9.00/);
    const second=await context.newPage(); await second.goto(mainUrl); await ready(second);
    assert.equal(await second.locator('#currency-view').inputValue(),'CNY');
    assert.match(await second.locator('#total').innerText(),/18.00/);
    console.log('Device: active currency ahead of voided expense; explicit selection survives reload; one-key recovery; independent activities; converted settlement currency; new tab; totals and keyboard focus verified.');
    if (serviceUrl) {
      const service=await browser.newPage({serviceWorkers:'block'});
      await service.goto(serviceUrl); await ready(service);
      await service.evaluate(async()=>{
        const a=await Studio.api('members',{name:'垫付人'}), b=await Studio.api('members',{name:'同行人'});
        const data={description:'门票',amount:'18.00',currency:'CNY',payer:a.id,people:[a.id,b.id],split_mode:'equal',split_values:{}};
        await Studio.api('entries',{id:crypto.randomUUID(),data});
      });
      await service.reload();await ready(service);
      assert.equal(await service.locator('#currency-view').inputValue(),'CNY');
      await service.locator('#currency-view').selectOption('USD');
      await service.reload();await ready(service);
      assert.equal(await service.locator('#currency-view').inputValue(),'USD');
      await service.locator('#ledger-currency-hint').getByRole('button',{name:'查看 CNY 账目'}).click();
      assert.match(await service.locator('#total').innerText(),/18.00/);
      console.log('Self-hosted: isolated session reopened its CNY 18.00 entry, preserved an explicit USD view, and restored CNY with one action.');
    }
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
