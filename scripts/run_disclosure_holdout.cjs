'use strict';
// Run against a frozen preview. Writes original readouts to a new evaluation file outside the site.
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {chromium} = require('playwright');
const {origin} = require('./measure_product_startup.cjs');

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function readQuestion(page, item) {
  await page.locator('#report-question').fill(item.question);
  await page.locator('#report-ask').click();
  await page.waitForFunction(question=>{
    return !document.querySelector('#report-ask').disabled &&
      (document.querySelector('#report-answer .asked')?.textContent === question ||
       document.querySelector('#report-ask-status').textContent.length>0);
  },item.question,{timeout:180000});
  const data=await page.evaluate(()=>{
    const text=selector=>document.querySelector(selector)?.textContent||'';
    const refs=Array.from(document.querySelectorAll('#report-citations .citation'),node=>({
      target:node.querySelector('[aria-haspopup="dialog"]')?.textContent || '',
      excerpts:Array.from(node.querySelectorAll('blockquote'),quote=>quote.textContent),
    }));
    return {question:text('#report-answer .asked'),answer:text('#report-answer .answer-text'),refs,
      status:text('#report-ask-status'),verification:document.querySelector('#report-answer-card').dataset.verification||''};
  });
  for(const [i,ref] of data.refs.entries()) {
    if(!ref.target)continue;
    const open=page.locator('#report-citations .citation').nth(i).locator('[aria-haspopup="dialog"]');
    try {
      await open.click();
      await page.locator('#source-viewer canvas[role="img"]:visible').waitFor();
      ref.original=await page.locator('#source-viewer [data-view="position"]').innerText();
    }catch(error){ref.openError=String(error);}
    finally {if(await page.locator('#source-viewer[open]').count())await page.keyboard.press('Escape');}
  }
  return data;
}
async function main() {
  const [registration,sourceDir,frozenSite,build,report]=process.argv.slice(2);
  if(!report)throw Error('Pass registration.json, original PDF directory, frozen docs directory, build ID, new result JSON.');
  const registered=await fs.readFile(registration),docket=JSON.parse(registered);
  for(const doc of Object.values(docket.documents)) {
    if(sha256(await fs.readFile(path.join(sourceDir,doc.file)))!==doc.sha256)throw Error('Original PDF does not match registration.');
  }
  const browser=await chromium.launch({channel:'msedge',headless:true}),site=await origin(frozenSite,false);
  try {
    const record={build,registrationSHA256:sha256(registered),engine:browser.version(),started:new Date().toISOString(),cases:[]};
    await fs.writeFile(report,JSON.stringify(record,null,2),{flag:'wx'});
    const context=await browser.newContext(),page=await context.newPage();
    let selected;
    await page.goto(new URL('evidence-review.html',site.address).href,{waitUntil:'domcontentloaded'});
    for(const item of docket.cases) {
      if(item.document!==selected) {
        await page.locator('#report-file').setInputFiles(path.join(sourceDir,docket.documents[item.document].file));
        selected=item.document;
      }
      const row={id:item.id,submitted:new Date().toISOString()};
      record.cases.push(row);
      await fs.writeFile(report,JSON.stringify(record,null,2));
      try { row.output=await readQuestion(page,item); }
      catch(error) {row.error=String(error);}
      finally {await fs.writeFile(report,JSON.stringify(record,null,2));}
      if(row.error)console.error(item.id,row.error);
      else console.log(item.id,row.output.verification,row.output.refs.map(ref=>ref.original));
    }
    record.finished=new Date().toISOString();
    await fs.writeFile(report,JSON.stringify(record,null,2));
  } finally {await browser.close();await site.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
