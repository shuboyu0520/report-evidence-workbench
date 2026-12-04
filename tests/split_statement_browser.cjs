'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

async function run() {
  const url = process.argv[2];
  if (!url) throw Error('Pass the URL of the locally served splitagent.html.');
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_BIN});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', err=>errors.push(err.message));
    const by = id=>page.locator('#'+id);
    await page.goto(url);
    await by('add-first-member').waitFor();
    assert.equal(await by('open-statement').isVisible(),false);
    await by('show-samples').locator('summary').click();
    assert.match(await by('sample-ledger').innerText(),/37.50/);
    assert.equal(await by('total').innerText(),'AUD 0.00');
    await by('show-samples').locator('summary').click();
    for(const width of [320,390,740,1366]) {
      await page.setViewportSize({width,height:844});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width);
      if(process.env.SPLIT_QA_DIR && [390,1366].includes(width)) {
        await page.screenshot({path:path.join(process.env.SPLIT_QA_DIR,'split-'+width+'.png'),fullPage:true});
      }
    }
    await page.setViewportSize({width:390,height:844});
    await by('add-first-member').click();
    for (const name of ['阿岚','阿舟']) {
      await by('member-name').fill(name);
      await by('add-member').click();
      await by('member-list').getByText(name,{exact:true}).waitFor();
    }
    await by('close-members').click();
    for (const [description,amount,currency,fx] of [['午餐','60','CNY',null],['机场车费','10','USD','1.5']]) {
      await by('manual').click();
      await by('description').fill(description);
      await by('amount').fill(amount);
      await by('currency').selectOption(currency);
      await by('payer').selectOption({label:'阿岚'});
      await by('participants').getByRole('button',{name:'选全组'}).click();
      await by('split-mode').selectOption('equal');
      if(fx) {
        await by('fx-currency').selectOption('AUD');
        await by('fx-rate').fill(fx);
      }
      await by('confirm').click();
      await by('ledger').getByText(description,{exact:true}).waitFor();
    }
    if(process.env.SPLIT_QA_DIR) {
      await page.setViewportSize({width:1366,height:844});
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.screenshot({path:path.join(process.env.SPLIT_QA_DIR,'split-posted.png'),fullPage:true});
      await page.setViewportSize({width:390,height:844});
    }
    await by('open-statement').click();
    const statement = await by('statement-text').inputValue();
    assert.match(statement,/阿舟 → 阿岚 CNY 30.00/);
    assert.match(statement,/阿舟 → 阿岚 AUD 7.50/);
    assert.doesNotMatch(statement,/费用明细|午餐|机场车费|USD|37.50|截图/);
    if(process.env.SPLIT_QA_DIR) await page.screenshot({path:path.join(process.env.SPLIT_QA_DIR,'split-statement.png')});
    await by('statement-details').check();
    assert.match(await by('statement-text').inputValue(),/机场车费 · 阿岚垫付 · AUD 15.00（票面 USD 10/);
    const filePromise=page.waitForEvent('download');
    await by('download-statement').click();
    const file=await filePromise;
    assert.equal(file.suggestedFilename(),'SplitAgent-结算清单.txt');
    assert.equal((await fs.readFile(await file.path(),'utf8')).replace(/^\uFEFF/,''),await by('statement-text').inputValue());
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.copiedStatement=value;}}}));
    await by('copy-statement').click();
    assert.equal(await page.evaluate(()=>window.copiedStatement),await by('statement-text').inputValue());
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('disabled');}}}));
    await by('copy-statement').click();
    assert.match(await by('statement-status').innerText(),/已选中/);
    await by('close-statement').click();
    await page.reload();
    await by('open-statement').click();
    assert.equal(await by('statement-text').inputValue(),statement);
    await by('close-statement').click();
    await by('show-samples').locator('summary').click();
    await by('sample-ledger').getByRole('button',{name:'以此新建'}).first().click();
    assert.equal(await by('description').inputValue(),'机场打车');
    assert.equal(await by('confirm').isDisabled(),true);
    assert.deepEqual(errors,[]);
    const legacy=await browser.newPage({serviceWorkers:'block'});
    await legacy.goto(new URL('studio/split-tools.js',url).href);
    await legacy.evaluate(()=>new Promise((resolve,reject)=>{
      const request=indexedDB.open('split-studio-v1',1);
      request.onupgradeneeded=()=>{
        const store=request.result.createObjectStore('entries',{keyPath:'id'});
        store.add({id:'legacy-1',description:'旧账',currency:'AUD',amount:'10.00',payer:11,people:[11,12],split_mode:'equal'});
      };
      request.onsuccess=()=>{request.result.close();resolve();};
      request.onerror=()=>reject(request.error);
    }));
    await legacy.goto(url);
    await legacy.locator('#ledger').getByText('旧账',{exact:true}).waitFor();
    await legacy.locator('#open-statement').click();
    assert.match(await legacy.locator('#statement-text').inputValue(),/小周 → 小林 AUD 5.00/);
    console.log('PASS responsive screens, first use, separate samples, multi-currency settlement, locked exchange, private summary, actual download, both clipboard paths, reload and legacy migration');
  } finally { await browser.close(); }
}
run().catch(err=>{console.error(err);process.exitCode=1;});
