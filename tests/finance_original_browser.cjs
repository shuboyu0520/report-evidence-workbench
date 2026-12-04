'use strict';
const {strict:assert} = require('node:assert');
const {createHash} = require('node:crypto');
const fs = require('node:fs/promises');
const {chromium} = require('playwright');

const original = 'PRIVATE SECTION A\fInvestment holdings\nU.S. government securities $ 2,345 $ 1,234\nCorporate securities\fGovernment bonds held to maturity\nOther passage 888\fPRIVATE END';
const hash = text=>createHash('sha256').update(text).digest('hex');
const input = (text,name='report.txt')=>({name,mimeType:'text/plain',buffer:Buffer.from(text)});
const question = '政府债券的持仓和账面金额是多少？';

async function readRecords(page) {
  return page.evaluate(()=>new Promise((resolve,reject)=>{
    const req=indexedDB.open('finance-evidence-notebook-v1');
    req.onsuccess=()=>{
      const db=req.result, tx=db.transaction('excerpts'), q=tx.objectStore('excerpts').getAll();
      q.onsuccess=()=>resolve(q.result); q.onerror=()=>reject(q.error);tx.oncomplete=()=>db.close();
    };
  }));
}

async function clip(page,body) {
  await page.locator('#report-file').setInputFiles(input(body));
  await page.locator('#report-question').fill(question);
  await page.locator('#report-ask').click();
  await page.locator('.answer-state').filter({hasText:'相关原文'}).waitFor();
  assert.equal(await page.locator('#notebook-save').isVisible(),false);
  const row=page.locator('.citation').filter({hasText:'2,345'});
  await row.getByRole('button',{name:'摘录到待核对'}).click();
  await row.getByRole('button',{name:'已摘录 · 待核对'}).waitFor();
}

async function run() {
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const ctx=await browser.newContext({viewport:{width:390,height:844}});
    const page=await ctx.newPage(), posts=[];
    page.on('request',req=>{if(req.method()==='POST')posts.push(req.url());});
    await page.goto(process.argv[2]);
    await clip(page,original);
    const [entry] = await readRecords(page);
    assert.equal(entry.kind,'passage'); assert.equal(entry.answer,''); assert.equal(entry.fact,undefined);
    assert.equal(entry.citations.length,1); assert.equal(entry.citations[0].page,2);
    assert.equal(entry.original.sha256,hash(original));
    assert.doesNotMatch(JSON.stringify(entry),/PRIVATE|Other passage 888|blob:/);
    await page.reload();
    await page.locator('#finance-notebook > summary').click();
    await page.getByText('1 条摘录 · 1 条待核对').waitFor();
    await page.locator('#notebook-items summary').click();
    const upload=page.locator('#notebook-items input[type=file]');
    await upload.setInputFiles(input(original.replace('SECTION A','SECTION B')));
    await page.getByText(/文件内容与原件不一致/).waitFor();
    assert.equal(await page.locator('dialog[open]').count(),0);
    await upload.setInputFiles(input(original,'renamed.txt'));
    const dialog=page.locator('#source-viewer[open]');
    await dialog.getByText('第 2 / 4 页',{exact:true}).waitFor();
    assert.match(await dialog.locator('pre').innerText(),/2,345/);
    await page.keyboard.press('Escape');
    await page.locator('#notebook-format').selectOption('csv');
    const next=page.waitForEvent('download');await page.locator('#notebook-export').click();
    const csv=await fs.readFile(await (await next).path(),'utf8');
    assert.ok(csv.includes(hash(original)));assert.match(csv,/"原文摘录 · 待核对","","","","","",""/);
    assert.doesNotMatch(csv,/PRIVATE|Other passage 888/);
    // Emulate a passage saved before original-file fingerprints existed.
    await page.evaluate(()=>new Promise((resolve,reject)=>{
      const req=indexedDB.open('finance-evidence-notebook-v1');
      req.onsuccess=()=>{const db=req.result,tx=db.transaction('excerpts','readwrite'),store=tx.objectStore('excerpts'),q=store.openCursor();
        q.onsuccess=()=>{const cursor=q.result;if(cursor){const old=cursor.value;delete old.original;old.note=old.note.split('\n\n原件 SHA-256：')[0];cursor.update(old);}};
        tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);};
    }));
    await page.reload();
    await clip(page,original);
    let records=await readRecords(page);
    assert.equal(records.length,2);assert.equal(records[0].id,entry.id);assert.equal(records[0].original,undefined);
    assert.equal(records[1].original.sha256,hash(original));
    await clip(page,original.replace('SECTION A','SECTION B'));
    records=await readRecords(page);
    assert.equal(records.length,3);
    assert.equal(new Set(records.filter(r=>r.original).map(r=>r.original.sha256)).size,2);
    const other=await ctx.newPage();
    await other.goto(process.argv[2]);
    await other.locator('#finance-notebook > summary').click();
    await other.locator('#notebook-items li').last().getByRole('button',{name:/从底稿移除/}).click();
    const currentRow=page.locator('.citation').filter({hasText:'2,345'});
    await currentRow.getByRole('button',{name:'摘录到待核对'}).click();
    await currentRow.getByRole('button',{name:'已摘录 · 待核对'}).waitFor();
    assert.equal((await readRecords(page)).length,3);
    assert.deepEqual(posts,[]);
    console.log('PASS pending quote only, all numeric fields empty, offline identifier, renamed original, same-name mismatch, distinct files and preserved legacy note');
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
