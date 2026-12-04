'use strict';
const {chromium}=require('playwright');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');

// Run a preregistered set through the upload UI. The full record is kept for independent grading.
async function run() {
  const [url,protocolFile,pdfDirectory,output,...selected]=process.argv.slice(2);
  if (!output) throw Error('Usage: node evaluate_finance_disclosure_ui.cjs <URL> <protocol.json> <PDF directory> <new-result.json> [case IDs]');
  const protocol=JSON.parse(await fs.readFile(protocolFile,'utf8'));
  const cases=protocol.cases.filter(c=>!selected.length || selected.includes(c.id));
  if (!cases.length) throw Error('No selected cases in the preregistration.');
  const documents=new Map();
  for (const c of cases) {
    if (documents.has(c.document)) continue;
    const doc=protocol.documents[c.document];
    const filename=path.resolve(pdfDirectory,doc.file);
    const sha=createHash('sha256').update(await fs.readFile(filename)).digest('hex');
    if (sha!==doc.sha256) throw Error('File SHA-256 differs from preregistration: '+doc.file);
    documents.set(c.document,filename);
  }
  const record=await fs.open(output,'wx');
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  const report={started:new Date().toISOString(),probe:protocolFile,results:[]};
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    await page.goto(url);
    let lastFile;
    for (const c of cases) {
      const file=documents.get(c.document);
      if (file!==lastFile) await page.locator('#report-file').setInputFiles(file);
      lastFile=file;
      await page.locator('#report-question').fill(c.question);
      await page.locator('#report-ask').click();
      await page.waitForFunction(()=>document.querySelector('.answer-state') ||
        (!document.querySelector('#report-ask').disabled && document.querySelector('#report-ask-status').textContent.trim()),null,{timeout:180000});
      const state=(await page.locator('.answer-state').allInnerTexts())[0] || await page.locator('#report-ask-status').innerText();
      const answer=(await page.locator('.answer-text').allInnerTexts())[0] || '';
      const citations=await page.locator('#report-citations .citation').evaluateAll(nodes=>nodes.map(n=>({
        page:Number(n.querySelector('a')?.textContent.match(/\d+/)?.[0]),
        quote:n.querySelector('blockquote')?.textContent||'',
      })));
      report.results.push({id:c.id,document:c.document,question:c.question,state,answer,citations});
      // A terminated review must retain observations already made and cannot overwrite a previous run.
      const bytes=Buffer.from(JSON.stringify(report,null,2));
      await record.write(bytes,0,bytes.length,0);
      console.log(c.id,state,citations.map(ref=>ref.page).join(','));
    }
  } finally {await record.close();await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
