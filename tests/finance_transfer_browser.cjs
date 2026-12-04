'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');
const site=process.argv[2];
const txt=(name,text)=>({name,mimeType:'text/plain',buffer:Buffer.from(text)});
const original=txt('原始持仓.txt','PRIVATE INTRO\fInvestment holdings\nU.S. government securities $ 2,345 $ 1,234\nCorporate securities\fPRIVATE END');
const second=txt('另一发行人.txt','口径：合并\n期间：年度\n单位：万元\n币种：CNY\n项目 | 2024 年度\n营业收入 | 312');
const openBook=p=>p.locator('#finance-notebook > summary').click();
async function ask(p,file,q) {
  await p.locator('#report-file').setInputFiles(file);
  await p.locator('#report-question').fill(q);
  await p.locator('#report-ask').click();
}
async function exportAs(p,format) {
  await p.locator('#notebook-format').selectOption(format);
  const next=p.waitForEvent('download');
  await p.locator('#notebook-export').click();
  return fs.readFile(await (await next).path());
}
const importFile=(p,data)=>p.locator('#notebook-import').setInputFiles({name:'底稿.json',mimeType:'application/json',buffer:data});
async function main() {
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const src=await browser.newPage(),dest=await browser.newContext({viewport:{width:390,height:844}}), posts=[];
    dest.on('request',r=>{if(r.method()==='POST') posts.push(r.url());});
    await src.goto(site);
    await ask(src,second,'2024 年合并营业收入是多少？');
    await src.locator('#notebook-save').click();await src.getByRole('button',{name:'已加入底稿'}).waitFor();
    await ask(src,original,'政府债券的持仓和账面金额是多少？');
    await src.getByRole('button',{name:'摘录到待核对'}).first().click();
    await src.getByRole('button',{name:'已摘录 · 待核对'}).first().waitFor();
    await openBook(src);
    const scope=src.locator('#notebook-scope');
    await scope.selectOption(await scope.locator('option').filter({hasText:'原始持仓'}).getAttribute('value'));
    await src.locator('#notebook-items summary').click();
    await src.getByRole('button',{name:'记录人工复核'}).click();
    await src.getByLabel('核对说明').fill('已回看第 2 页的持仓行');
    await src.getByRole('button',{name:'保存复核记录'}).click();
    await src.getByText('人工复核 · 已对照原文',{exact:true}).waitFor();
    const bytes=await exportAs(src,'backup'), data=JSON.parse(bytes);
    assert.equal(data.entries.length,1);
    assert.doesNotMatch(bytes.toString(),/PRIVATE INTRO|PRIVATE END|另一发行人|blob:|"id":/);
    const one=await dest.newPage(), two=await dest.newPage();
    await Promise.all([one,two].map(async p=>{await p.goto(site);await openBook(p);await importFile(p,bytes);await p.getByText(/预计添加 1 条/).waitFor();}));
    await two.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal(await two.locator('#notebook-items li').count(),0);
    await importFile(two,bytes);await two.getByText(/预计添加 1 条/).waitFor();
    await Promise.all([one,two].map(p=>p.getByRole('button',{name:'确认添加'}).click()));
    await Promise.all([one,two].map(p=>p.locator('#notebook-import-status').filter({hasText:/已添加/}).waitFor()));
    const counts=await Promise.all([one,two].map(p=>p.locator('#notebook-import-status').innerText()));
    assert.ok(counts.some(s=>s.includes('已添加 0 条')) && counts.some(s=>s.includes('已添加 1 条')));
    await one.reload();await openBook(one);
    await one.getByText('从备份导入',{exact:true}).waitFor();
    await one.locator('#notebook-items summary').click();
    await one.getByText('已回看第 2 页的持仓行',{exact:true}).waitFor();
    await one.locator('#notebook-items input[type=file]').setInputFiles({...original,name:'renamed.txt'});
    await one.locator('#source-viewer[open]').getByText('第 2 / 3 页',{exact:true}).waitFor();
    await one.keyboard.press('Escape');
    const csv=(await exportAs(one,'csv')).toString();
    assert.match(csv,/从备份导入/);assert.match(csv,/已回看第 2 页/);assert.match(csv,/2,345/);
    await importFile(one,bytes);await one.getByText(/预计添加 0 条/).waitFor();
    assert.equal(await one.locator('#notebook-import-confirm').isDisabled(),true);
    const bad={...data,entries:[{...data.entries[0],question:'额外条目',note:'fresh'},{...data.entries[0],citations:[{quote:'损坏',page:-2}]}]};
    await importFile(one,Buffer.from(JSON.stringify(bad)));await one.getByText(/字段格式有误/).waitFor();
    assert.equal(await one.locator('#notebook-items li').count(),1);
    assert.deepEqual(posts,[]);
    console.log('PASS two clean profiles, filtered backup, cancel, atomic concurrent merge, portable human review, private original reopened on physical page 2, malformed import leaves data intact, no posts');
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
