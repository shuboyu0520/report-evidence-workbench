'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const http=require('node:http');
const {firefox,webkit,chromium}=require('playwright');

// Usage: node tests/product_crossbrowser.cjs <local docs directory> [firefox|webkit|edge] [real PDF]
const docsDir=process.argv[2], engine=process.argv[3], realPDF=process.argv[4];
const engines={firefox,webkit,edge:chromium};
const output=process.env.CROSS_QA_DIR;
const results={engine,viewport:{width:390,height:844},checks:[],errors:[]};
const filesRoot=path.join(__dirname,'..','docs','studio');

// Cut the actual path to the local site. This also works when a browser's DevTools
// offline switch interrupts navigation before its service worker can answer.
async function testOrigin(directory) {
  const root=path.resolve(directory), files=new Map();
  for(const item of await fs.readdir(root,{recursive:true,withFileTypes:true})) {
    if(!item.isFile()) continue;
    const absolute=path.join(item.parentPath,item.name);
    files.set('/'+path.relative(root,absolute).split(path.sep).join('/'),absolute);
  }
  const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript',
    '.json':'application/json','.txt':'text/plain; charset=utf-8','.png':'image/png','.svg':'image/svg+xml',
    '.webmanifest':'application/manifest+json','.pdf':'application/pdf','.wasm':'application/wasm'};
  const server=http.createServer(async(req,res)=>{
    try {
      const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
      const file=files.get(pathname==='/'?'/index.html':pathname);
      if(req.method!=='GET' || !file) {res.writeHead(404);res.end();return;}
      const body=await fs.readFile(file);
      res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache','Content-Length':body.length});
      res.end(body);
    } catch {res.writeHead(400);res.end();}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address='http://127.0.0.1:'+server.address().port+'/';
  let stopped=false;
  async function disconnect() {
    if(stopped) return;
    stopped=true;
    const closed=new Promise(resolve=>server.close(resolve));
    server.closeAllConnections();await closed;
  }
  return {address,disconnect};
}

async function download(page,button) {
  const start=page.waitForEvent('download');
  await button.click();
  const file=await start, saved=await file.path();
  assert.equal(await file.failure(),null);
  return {name:file.suggestedFilename(),bytes:await fs.readFile(saved)};
}
async function offline(origin,page) {
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker?.controller),null,{timeout:35000});
  await origin.disconnect();
  assert.equal(await page.evaluate(()=>fetch('uncached-network-probe?nonce='+Date.now(),{cache:'no-store'}).then(()=>false,()=>true)),true,
    'Offline mode must block an uncached same-origin request');
  await page.reload({waitUntil:'domcontentloaded'});
}
function passed(step) {
  results.checks.push(step);console.log('PASS',engine,step);
}
async function finance(origin,page) {
  const by=id=>page.locator('#'+id);
  await page.goto(new URL('evidence-review.html',origin.address).href);
  const first=page.locator('.daily-question').first();
  await first.click();
  assert.ok((await by('report-question').inputValue()).length>5);
  assert.ok(await by('research-lead').isVisible());
  assert.match(await by('research-article').getAttribute('href'),/^https:\/\//);
  passed('finance.news opens a sourced question');
  await by('report-file').setInputFiles(path.join(filesRoot,'alphabet-2024-income.txt'));
  await by('report-question').fill('2024 年合并营业收入是多少？');
  await by('report-ask').click();
  await by('report-answer').filter({hasText:'350,018'}).waitFor();
  await by('report-citations').locator('[aria-haspopup="dialog"]').first().click();
  const viewer=by('source-viewer');await viewer.waitFor();
  assert.match(await viewer.locator('pre').innerText(),/350,018/);
  await page.keyboard.press('Escape');await viewer.waitFor({state:'detached'});
  passed('finance.local TXT, source table and original page');
  await by('notebook-save').click();await by('notebook-count').filter({hasText:'1 条摘录'}).waitFor();
  await page.reload();await by('finance-notebook').locator('summary').first().click();
  await by('notebook-items').locator('li').waitFor();
  await by('notebook-format').selectOption('csv');
  const table=await download(page,by('notebook-export'));
  assert.match(table.name,/\.csv$/);assert.match(table.bytes.toString(),/350018/);
  passed('finance.notebook survives reload and downloads CSV');
  if(realPDF) {
    await by('report-file').setInputFiles(realPDF);
    await by('report-question').fill('Alphabet 2026 年第三季度集团合并营收是多少百万美元？');
    await by('report-ask').click();
    const link=by('report-citations').locator('[aria-haspopup="dialog"]').first();
    await link.click();await viewer.locator('canvas:visible').waitFor({timeout:45000});
    assert.ok(await viewer.locator('canvas:visible').evaluate(c=>c.width>0 && c.height>0));
    const before=(await viewer.locator('[data-view="position"]').innerText()).match(/第\s*(\d+)\s*\/\s*9\s*页/);
    assert.ok(before,'expected the nine-page Alphabet Q3 release');
    const number=Number(before[1]), next=number<9;
    await viewer.getByRole('button',{name:next?'下一页':'上一页'}).click();
    await viewer.getByText('第 '+(number+(next?1:-1))+' / 9 页',{exact:true}).waitFor();
    await page.keyboard.press('Escape');await viewer.waitFor({state:'detached'});
    passed('finance.real nine-page PDF and next original page');
  }
  await offline(origin,page);
  await by('notebook-count').filter({hasText:'1 条摘录'}).waitFor();
  await page.locator('.daily-question').first().waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  passed('finance.cached news and saved excerpts after offline reload');
}
async function split(origin,page) {
  const by=id=>page.locator('#'+id);
  await page.goto(new URL('splitagent.html',origin.address).href);
  await by('add-first-member').click();
  for(const name of ['同行甲','同行乙']) {
    await by('member-name').fill(name);await by('add-member').click();
    await by('member-list').getByText(name,{exact:true}).waitFor();
  }
  await by('close-members').click();await by('manual').click();
  await by('description').fill('车费样例');await by('amount').fill('10.01');
  await by('currency').selectOption('AUD');await by('payer').selectOption({label:'同行甲'});
  await by('participants').getByRole('button',{name:'选全组'}).click();await by('split-mode').selectOption('equal');
  await by('confirm').click();await by('ledger').getByText('车费样例',{exact:true}).waitFor();
  assert.match(await by('total').innerText(),/10.01/);
  passed('split.two members and one 10.01 AUD expense');
  await by('open-statement').click();await by('statement-recipient').selectOption({label:'同行乙'});
  const statement=await download(page,by('download-statement'));
  assert.match(statement.bytes.toString(),/同行乙/);assert.match(statement.bytes.toString(),/AUD 5.00/);
  await by('close-statement').click();await by('open-backup').click();
  const backup=await download(page,by('save-backup'));const saved=JSON.parse(backup.bytes);
  assert.equal(saved.entries[0].amount,'10.01');assert.equal(saved.members.length,2);await by('close-backup').click();
  passed('split.personal statement and JSON backup downloads');
  const firstTitle=await by('wallet-title').innerText();
  await by('open-activities').click();await by('activity-name').fill('第二次活动');
  await by('create-activity').getByRole('button').click();await by('wallet-title').filter({hasText:'第二次活动'}).waitFor();
  await by('add-first-member').waitFor();assert.match(await by('total').innerText(),/0.00/);
  await by('open-activities').click();await by('activity-list').selectOption({label:firstTitle});
  await by('switch-activity').getByRole('button').click();await by('ledger').getByText('车费样例',{exact:true}).waitFor();
  passed('split.second activity is empty and original ledger survives switching');
  await offline(origin,page);
  await by('ledger').getByText('车费样例',{exact:true}).waitFor();
  await by('open-activities').click();await by('activity-list').selectOption({label:'第二次活动'});
  await by('switch-activity').getByRole('button').click();await by('wallet-title').filter({hasText:'第二次活动'}).waitFor();
  await by('open-backup').click();await by('backup-file').setInputFiles({name:'账本验证.json',mimeType:'application/json',buffer:backup.bytes});
  await by('restore-backup').click();await by('backup-message').filter({hasText:'已恢复'}).waitFor();
  await by('close-backup').click();await by('ledger').getByText('车费样例',{exact:true}).waitFor();
  assert.match(await by('total').innerText(),/10.01/);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  passed('split.offline reload, activity switch and backup restore');
}
async function main() {
  if(!docsDir || !engines[engine]) throw Error('Pass the local docs directory and one of firefox, webkit, edge.');
  const browser=await engines[engine].launch(engine==='edge'?{channel:'msedge',headless:true}:{headless:true});
  results.version=browser.version();
  try {
    for(const [name,flow] of [['finance',finance],['split',split]]) {
      const origin=await testOrigin(docsDir);
      const context=await browser.newContext({viewport:results.viewport,acceptDownloads:true,serviceWorkers:'allow'});
      const page=await context.newPage();page.setDefaultTimeout(20000);
      const consoleErrors=[];
      page.on('pageerror',e=>consoleErrors.push(e.message));
      try {
        await flow(origin,page);assert.deepEqual(consoleErrors,[]);
      } catch(error) {
        const detail={flow:name,after:results.checks.at(-1),error:error.message,consoleErrors,url:page.url()};
        detail.cache=await page.evaluate(async()=>({
          controller:navigator.serviceWorker?.controller?.state||null,
          registrations:(await navigator.serviceWorker?.getRegistrations()||[]).map(r=>({active:r.active?.state,waiting:r.waiting?.state,installing:r.installing?.state})),
          caches:await caches.keys(),
        })).catch(()=>null);
        results.errors.push(detail);console.error('FAIL',engine,JSON.stringify(detail));
        if(output) await page.screenshot({path:path.join(output,engine+'-'+name+'-failure.png')}).catch(()=>{});
      } finally {await context.close();await origin.disconnect();}
    }
  } finally {await browser.close();}
  if(output) await fs.writeFile(path.join(output,engine+'-crossbrowser.json'),JSON.stringify(results,null,2),'utf8');
  console.log(engine,results.version,results.checks.length+' passed',results.errors.length+' failed');
  if(results.errors.length)process.exitCode=1;
}
main().catch(error=>{console.error(error);process.exitCode=1;});
