'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {stat} = require('node:fs/promises');
const {chromium} = require('playwright');

// Supply an original 15–32 MiB PDF with selectable text and an investment schedule.
async function run() {
  const [entry,original] = process.argv.slice(2);
  const file = await stat(original);
  const mib = 1024 * 1024;
  assert.ok(file.size > 15*mib && file.size <= 32*mib);
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    const posts=[],errors=[];
    page.on('request',r=>{if (r.method()==='POST') posts.push(new URL(r.url()).pathname);});
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(entry);
    const service = await page.locator('meta[name=studio-runtime]').getAttribute('content') === 'service';
    await page.locator('#report-file').setInputFiles(original);
    if (service) await page.locator('#report-source-status').getByText(/只在本浏览器/).waitFor();
    const activeName = await page.locator('#report-source-name').innerText();
    assert.equal(activeName,path.basename(original));
    for (const [name,size,limit] of [['too-large.pdf',32*mib+1,32],['too-large.txt',15*mib+1,15],['empty.pdf',0,0]]) {
      await page.locator('#report-file').evaluate((input,{name,size})=>{
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(size)],name));
        input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
      },{name,size});
      const note = await page.locator('#report-source-status').innerText();
      assert.ok(note.includes(limit ? limit+' MiB' : '为空'),note);
      assert.ok(note.includes(activeName));
    }
    await page.locator('#report-question').fill('投资附注是否单列政府债券持仓？');
    await page.locator('#report-ask').click();
    await page.locator('.answer-state').getByText('相关原文',{exact:true}).waitFor({timeout:160000});
    const first = page.locator('#report-citations .citation').first();
    await first.getByRole('button',{name:'摘录到待核对'}).click();
    await first.getByRole('button',{name:'已摘录 · 待核对'}).waitFor();
    const sourceLabel = await first.locator('.citation-heading a').innerText();
    await page.reload();
    await page.locator('#finance-notebook > summary').click();
    await page.locator('#notebook-items summary').first().click();
    await page.locator('#notebook-items input[type=file]').first().setInputFiles(original);
    const dialog = page.locator('#source-viewer[open]');
    await dialog.locator('canvas:visible').waitFor({timeout:45000});
    const position = await dialog.locator('[data-view=position]').innerText();
    assert.equal(position.match(/\d+/)[0],sourceLabel.match(/\d+/)[0]);
    assert.deepEqual(posts,[]);assert.deepEqual(errors,[]);
    console.log(JSON.stringify({bytes:file.size,mode:service?'service':'device',original:activeName,position,posts:posts.length,invalidReplacements:3}));
  } finally {await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
