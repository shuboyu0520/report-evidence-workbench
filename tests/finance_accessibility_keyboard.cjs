'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium}=require('playwright');

async function tabTo(page,target) {
  for (let i=0;i<100;i++) {
    if (await target.evaluate(el=>document.activeElement===el)) return;
    await page.keyboard.press('Tab');
  }
  throw Error('Keyboard focus could not reach the target.');
}
async function run(zoom,url,pdf) {
  const base=await fs.realpath(os.tmpdir());
  const profile=await fs.mkdtemp(path.join(base,'finance-access-'));
  let context;
  try {
    await fs.mkdir(path.join(profile,'Default'));
    if (zoom) {
      // Chromium's native page zoom. DPR alone would leave the layout size unchanged.
      const level=Math.log(2)/Math.log(1.2);
      await fs.writeFile(path.join(profile,'Default','Preferences'),JSON.stringify({profile:{default_zoom_level:level},partition:{default_zoom_level:{x:level}}}));
    }
    context=await chromium.launchPersistentContext(profile,{executablePath:process.env.CHROME_BIN,viewport:zoom?null:{width:320,height:690},args:['--window-size=656,800'],serviceWorkers:'block'});
    const p=context.pages()[0];
    await p.goto(url);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if(zoom)assert.equal(await p.evaluate(()=>devicePixelRatio),2);
    await p.locator('.daily-question').first().waitFor();
    await tabTo(p,p.locator('.daily-question').first());await p.keyboard.press('Enter');
    assert.equal(await p.locator('#report-question').evaluate(n=>n===document.activeElement),true);
    async function choose(file) {
      await tabTo(p,p.locator('#report-file'));
      const pending=p.waitForEvent('filechooser');await p.keyboard.press('Enter');await(await pending).setFiles(file);
    }
    await choose({name:'corrupt.pdf',mimeType:'application/pdf',buffer:Buffer.from('invalid PDF')});
    await tabTo(p,p.locator('#report-ask'));await p.keyboard.press('Enter');
    await p.waitForFunction(()=>/文件结构/.test(document.getElementById('report-ask-status').textContent));
    assert.equal(await p.locator('#report-file').evaluate(n=>n===document.activeElement),true);
    await choose(pdf);
    await p.locator('#report-question').fill('投资附注是否单列政府债券持仓？若有，其账面金额是多少？');
    await tabTo(p,p.locator('#report-ask'));await p.keyboard.press('Enter');
    await p.locator('.answer-state').waitFor({timeout:90000});
    assert.equal(await p.locator('#answer-title').evaluate(n=>n===document.activeElement && n.getBoundingClientRect().top>=0 && n.getBoundingClientRect().bottom<=innerHeight),true);
    const ref=p.locator('.citation-heading a').first();await tabTo(p,ref);
    const prior=await p.evaluate(()=>scrollY);
    await p.keyboard.press('Enter');const dlg=p.locator('#source-viewer[open]');await dlg.locator('canvas:not([hidden])').waitFor();
    await tabTo(p,dlg.locator('.source-tools summary'));await p.keyboard.press('Enter');
    const dest=dlg.locator('[data-view=destination]');await tabTo(p,dest);
    await dest.fill('9999');await p.keyboard.press('Enter');assert.match(await dlg.locator('[data-view=feedback]').innerText(),/整数页码/);
    await dest.fill('210');await p.keyboard.press('Enter');await p.waitForFunction(()=>document.querySelector('[data-view=position]')?.textContent.startsWith('第 210 /'));
    if (zoom) {
      assert.equal(await dlg.locator('.source-tools').evaluate(n=>n.open),false);
      assert.equal(await dlg.locator('.source-body').evaluate(n=>n===document.activeElement && n.getBoundingClientRect().height>=130 && n.getBoundingClientRect().bottom<=innerHeight),true);
      await tabTo(p,dlg.locator('.source-tools summary'));await p.keyboard.press('Enter');
      const text=dlg.locator('[data-view=text-mode]');await tabTo(p,text);await p.keyboard.press('Enter');
      await dlg.locator('[data-view=text]:not([hidden])').waitFor();
      assert.equal(await dlg.locator('.source-tools').evaluate(n=>n.open),false);
    }
    await p.keyboard.press('Escape');
    assert.equal(await ref.evaluate(n=>n===document.activeElement),true);
    assert.ok(Math.abs((await p.evaluate(()=>scrollY))-prior)<=2);
    console.log('PASS',zoom?'native 200%':'320px','keyboard recovery, visible answer, original page, Escape and previous scroll');
  } finally {
    await context?.close();
    const actual=await fs.realpath(profile);
    if(path.dirname(actual)!==base || !path.basename(actual).startsWith('finance-access-'))throw Error('Unexpected browser test profile path');
    await fs.rm(actual,{recursive:true,force:true,maxRetries:5});
  }
}
(async()=>{const [url,pdf]=process.argv.slice(2);if(!pdf)throw Error('Supply the entry URL and MetLife FY2024 10-K PDF.');await run(false,url,pdf);await run(true,url,pdf);})().catch(e=>{console.error(e);process.exitCode=1});
