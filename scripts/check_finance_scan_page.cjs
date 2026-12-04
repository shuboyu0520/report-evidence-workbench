'use strict';
const {chromium}=require('playwright');
const fs=require('node:fs/promises'), path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
async function run(){
 const [url,folder]=process.argv.slice(2);
 if(!folder) throw Error('Supply the reader URL and a fixture directory containing scan.pdf and mixed.pdf.');
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
  const ocrRequests=[],posts=[];page.on('request',r=>{if(r.url().includes('/ocr/'))ocrRequests.push(r.url());if(r.method()==='POST')posts.push(r.url());});
  await page.goto(url);
  async function upload(name){await page.locator('#report-file').setInputFiles(path.join(folder,name+'.pdf'));await page.locator('#report-question').fill('2024 年合并净利润是多少？');await page.locator('#report-ask').click();await page.locator('.answer-state').waitFor();await page.locator('#scan-recovery').waitFor();}
  await upload('scan');assert.match(await page.locator('.answer-text').innerText(),/没有可检索/);assert.equal(await page.locator('#scan-page').inputValue(),'1');
  await upload('mixed');assert.match(await page.locator('.answer-text').innerText(),/未覆盖/);assert.equal(await page.locator('#scan-page').inputValue(),'2');
  assert.equal(ocrRequests.length,0);assert.equal(posts.length,0);
  await page.locator('#scan-open').click();const dialog=page.locator('#source-viewer[open]'),draft=dialog.locator('[data-scan=draft]'),read=dialog.locator('[data-scan=recognize]');
  await read.waitFor();assert.match(await dialog.locator('[data-view=position]').innerText(),/第 2 \/ 2 页/);
  await read.click();await page.waitForFunction(()=>{const d=document.querySelector('[data-scan=draft]');return d && !d.readOnly && d.value.length>0},null,{timeout:120000});
  const raw=await draft.inputValue();assert.match(raw,/income|revenue/i);console.log('Actual local OCR:',raw.replace(/\s+/g,' ').slice(0,300));
  assert.match(await page.locator('#notebook-count').innerText(),/^0/);
  await draft.fill('Net income (310), USD millions');await dialog.locator('[data-scan=save]').click();await page.waitForFunction(()=>document.getElementById('notebook-count').textContent.includes('1 条待核对'));
  if(process.env.QA_SHOT)await dialog.screenshot({path:process.env.QA_SHOT});
  await dialog.locator('[data-view=previous]').click();assert.equal(await draft.isVisible(),false);await dialog.locator('[data-view=next]').click();assert.equal(await draft.inputValue(),'Net income (310), USD millions');
  await page.keyboard.press('Escape');await page.locator('#finance-notebook summary').first().click();
  const file=path.join(folder,'mixed.pdf'),sha=createHash('sha256').update(await fs.readFile(file)).digest('hex');
  const download=page.waitForEvent('download');await page.locator('#notebook-export').click();const note=await fs.readFile(await (await download).path(),'utf8');
  for(const token of [sha,'mixed.pdf','原文第 2 页','待核对','OCR','Net income (310)']) assert.ok(note.includes(token),token);
  assert.match(await page.locator('.answer-state').innerText(),/证据不足/);
  assert.equal(posts.length,0);assert.ok(ocrRequests.length>0);console.log('PASS opt-in page OCR, user correction, exact page and original file hash, export pending, no automatic metric or service call');
  const offline=await browser.newPage({serviceWorkers:'block'});
  await offline.route('**/vendor/ocr/**',r=>r.abort());
  await offline.goto(url);await offline.locator('#report-file').setInputFiles(path.join(folder,'scan.pdf'));await offline.locator('#report-question').fill('净利润是多少？');await offline.locator('#report-ask').click();await offline.locator('#scan-open').click();
  const draw=offline.locator('#source-viewer[open]');await draw.locator('[data-scan=recognize]').click();await draw.getByText('本页识别未完成。可对照图像手工输入，或稍后重试。',{exact:true}).waitFor();
  await draw.locator('[data-scan=draft]').fill('Revenue 2,150, USD millions');await draw.locator('[data-scan=save]').click();
  await offline.waitForFunction(()=>document.getElementById('notebook-count').textContent.includes('1 条待核对'));
  await offline.keyboard.press('Escape');await offline.locator('#finance-notebook summary').first().click();
  const get=offline.waitForEvent('download');await offline.locator('#notebook-export').click();const manual=await fs.readFile(await(await get).path(),'utf8');for(const token of ['原文第 1 页','手工转录','待核对','Revenue 2,150'])assert.ok(manual.includes(token),token);
  console.log('PASS failed OCR falls back to manual pending note on physical page 1');
  const direct=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
  let release;
  await direct.route('**/tesseract.min.js',async route=>{await new Promise(ok=>release=ok);await route.abort();});
  await direct.goto(url);await direct.locator('#report-file').setInputFiles(path.join(folder,'mixed.pdf'));
  await direct.locator('#report-view-source').click();
  const viewer=direct.locator('#source-viewer[open]');await viewer.locator('[data-view=next]').click();
  await viewer.locator('.source-tools summary').click();await viewer.locator('[data-view=scan-this]').click();
  const loading=direct.waitForRequest('**/tesseract.min.js');
  await viewer.locator('[data-scan=recognize]').click();await loading;
  await viewer.locator('[data-view=previous]').click();release();
  assert.equal(await viewer.locator('[data-scan=draft]').isVisible(),false);
  await viewer.locator('[data-view=next]').click();assert.equal(await viewer.locator('[data-scan=draft]').inputValue(),'');
  assert.equal(await viewer.locator('[data-scan=save]').isEnabled(),false);
  console.log('PASS direct original-page workflow before asking, page navigation discards a cancelled OCR job');
 }finally{await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1});
