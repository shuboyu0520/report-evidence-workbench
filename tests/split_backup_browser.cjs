'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require('playwright');

async function run() {
  const url=process.argv[2];
  if(!url) throw Error('Pass a locally served splitagent.html URL.');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  const errors=[];
  async function openPage(width) {
    const page=await browser.newPage({viewport:{width,height:820},serviceWorkers:'block',acceptDownloads:true});
    page.on('pageerror',err=>errors.push(err.message));
    await page.goto(url);
    await page.locator('#add-first-member').waitFor();
    await page.waitForFunction(()=>!document.getElementById('parse').disabled);
    return page;
  }
  const file=(contents,name='账本.json')=>({name,mimeType:'application/json',buffer:Buffer.isBuffer(contents)?contents:Buffer.from(contents)});
  const snapshot=page=>page.evaluate(async()=>{const {exportedAt,...data}=await SplitDevice.snapshot();return data;});
  try {
    const src=await openPage(1280);
    await src.evaluate(async()=>{
      const a=await SplitDevice.saveMember(null,{name:'同行A'}), b=await SplitDevice.saveMember(null,{name:'同行B'});
      const group=[a.id,b.id];
      const ticket={description:'晚餐',amount:'30.00',currency:'CNY',payer:a.id,people:group,split_mode:'items',split_values:{},
        items:[{description:'主食',amount:'24.00',people:group},{description:'饮料',amount:'6.00',people:[b.id]}],
        fx:{currency:'AUD',rate:'0.2',date:null,source:'manual'},
        receipt:{source:'合计 30.00 CNY',currency:'CNY',amount:'30.00',image:document.createElement('canvas').toDataURL('image/jpeg')}};
      await SplitDevice.saveEntry('receipt-fx',ticket);
      await SplitDevice.saveEntry('receipt-fx',{...ticket,description:'晚餐已核对'},1);
      await SplitDevice.saveEntry('travel-usd',{description:'车费',amount:'11.25',currency:'USD',payer:b.id,people:group,split_mode:'equal',split_values:{}});
      await SplitDevice.saveMember(a,{name:'甲方'});
      await SplitDevice.saveMember(b,{active:false});
    });
    await src.reload();
    await src.locator('#ledger').getByText('晚餐已核对',{exact:true}).click();
    await src.locator('#ledger .edit-entry').click();
    await src.locator('#description').fill('待核对的晚餐');
    await src.locator('#open-backup').click();
    await src.locator('#save-backup').click();
    await src.locator('#backup-message').getByText(/先在费用表单中保存/).waitFor();
    await src.keyboard.press('Escape');
    await src.locator('#save-draft').click();
    await src.locator('#saved-strip').waitFor();
    await src.context().setOffline(true);
    await src.locator('#open-backup').click();
    const downloading=src.waitForEvent('download');
    await src.locator('#save-backup').click();
    const downloaded=await downloading;
    const bytes=await fs.readFile(await downloaded.path());
    const parsed=JSON.parse(bytes);
    assert.match(downloaded.suggestedFilename(),/^SplitAgent-账本-.*\.json$/);
    assert.equal(parsed.saved.draft.entryVersion,2);
    assert.equal(parsed.entries.find(e=>e.id==='receipt-fx').version,2);
    assert.equal(parsed.members.find(m=>!m.active).version,2);
    const dest=await openPage(390);
    await dest.context().setOffline(true);
    await dest.locator('#open-backup').click();
    await dest.locator('#backup-file').setInputFiles(file(bytes));
    await dest.locator('#restore-backup').waitFor();
    assert.match(await dest.locator('#backup-counts').innerText(),/2 位成员（含 1 位已移出） · 2 笔费用 · 1 份已保存草稿/);
    assert.match(await dest.locator('#backup-totals').innerText(),/AUD 6.00 \/ USD 11.25/);
    assert.equal(await dest.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if(process.env.SPLIT_BACKUP_SCREENSHOT) await dest.screenshot({path:process.env.SPLIT_BACKUP_SCREENSHOT});
    await dest.keyboard.press('Escape');
    assert.equal((await snapshot(dest)).members.length,0);
    await dest.locator('#open-backup').click();
    await dest.locator('#backup-file').setInputFiles(file(bytes));
    await dest.locator('#restore-backup').click();
    await dest.locator('#backup-message').getByText(/账本已恢复/).waitFor();
    assert.deepEqual(await snapshot(src),await snapshot(dest));
    await dest.keyboard.press('Escape');
    await dest.context().setOffline(false);
    await dest.reload();
    await dest.locator('#restore-draft').click();
    assert.equal(await dest.locator('#description').inputValue(),'待核对的晚餐');
    await dest.locator('#confirm').click();
    await dest.locator('#ledger').getByText('待核对的晚餐',{exact:true}).waitFor();
    assert.equal((await snapshot(dest)).entries.find(e=>e.id==='receipt-fx').version,3);
    const next=await dest.evaluate(()=>SplitDevice.saveMember(null,{name:'同行C'}));
    assert.ok(next.id>Math.max(...parsed.members.map(m=>m.id)));
    await dest.locator('#open-backup').click();
    await dest.locator('#backup-file').setInputFiles(file(bytes));
    await dest.locator('#backup-message').getByText(/已有成员/).waitFor();
    assert.equal(await dest.locator('#restore-backup').isDisabled(),true);

    const empty=await openPage(320);
    await empty.locator('#open-backup').click();
    const cases=[
      [v=>{v.version='1';},/v1 至 v4/],
      [v=>{v.version=2;},/还款记录格式/],
      [v=>{v.entries[1].id=v.entries[0].id;},/编号重复/],
      [v=>{v.members.push(v.members[0]);},/重复编号/],
      [v=>{v.members[1].name=v.members[0].name;},/重复的成员称呼/],
      [v=>{v.entries[0].payer='2';},/字段无效/],
      [v=>{v.entries[0].amount=12;},/字段无效/],
      [v=>{v.entries[0].items[0].amount='800';},/无法对平/],
      [v=>{v.entries[0].items[0].people=[999];},/明细格式/],
      [v=>{v.entries[0].fx.currency='EUR';},/汇率字段/],
      [v=>{v.entries[0].receipt.image='data:image/svg+xml,not-a-receipt';},/小票凭证/],
      [v=>{v.saved.draft.entryVersion=200;},/原账单/],
      [v=>{v.saved.draft.data.people.push(999);},/未知成员/],
      [v=>{v.entries[0].created='2024-02-31T00:00:00Z';},/日期/]
    ];
    for(const [alter,message] of cases) {
      const value=structuredClone(parsed);alter(value);
      await empty.locator('#backup-file').setInputFiles(file(JSON.stringify(value)));
      await empty.locator('#backup-message').getByText(message).waitFor();
      assert.equal(await empty.locator('#backup-preview').isVisible(),false);
    }
    await empty.locator('#backup-file').setInputFiles(file('broken'));
    await empty.locator('#backup-message').getByText(/有效 JSON/).waitFor();
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'split-backup-limit-'));
    const oversized=path.join(dir,'oversized.json');
    try {
      await fs.writeFile(oversized,'');await fs.truncate(oversized,64*1024*1024+1);
      await empty.locator('#backup-file').setInputFiles(oversized);
      await empty.locator('#backup-message').getByText(/超过 64 MiB/).waitFor();
    }finally{await fs.unlink(oversized);await fs.rmdir(dir);}
    assert.deepEqual((await snapshot(empty)).members,[]);
    const rejected=await empty.evaluate(async backup=>{
      const add=IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add=function(row,...args) {
        // Make the second entry fail after the members and first entry were queued.
        if(this.name==='entries' && row.id==='travel-usd')return add.call(this,{...row,id:'receipt-fx'},...args);
        return add.call(this,row,...args);
      };
      try {await SplitDevice.restore(backup);return false;}
      catch {return true;}
      finally {IDBObjectStore.prototype.add=add;}
    },parsed);
    assert.equal(rejected,true);
    assert.deepEqual(await snapshot(empty),{format:'splitagent-device-ledger',version:1,members:[],entries:[],saved:{version:0,draft:null}});
    await empty.locator('#backup-file').setInputFiles(file(bytes));
    await empty.locator('#restore-backup').waitFor();
    await empty.evaluate(()=>SplitDevice.saveMember(null,{name:'并发写入'}));
    await empty.locator('#restore-backup').click();
    await empty.locator('#backup-message').getByText(/已有关|已有成员/).waitFor();
    const after=await snapshot(empty);
    assert.deepEqual(after.members.map(m=>m.name),['并发写入']);
    assert.equal(after.entries.length,0);
    assert.deepEqual(after.saved,{version:0,draft:null});
    const legacy=await openPage(390), old=structuredClone(parsed);
    const oldBill=old.entries.find(entry=>entry.id==='travel-usd');
    delete oldBill.created;delete oldBill.version;delete oldBill.split_mode;delete oldBill.split_values;
    await legacy.evaluate(data=>SplitDevice.restore(data),old);
    assert.deepEqual((await snapshot(legacy)).entries.find(entry=>entry.id==='travel-usd'),oldBill);
    const service=await browser.newPage({serviceWorkers:'block'});
    await service.route(url,async route=>{
      const response=await route.fetch();
      await route.fulfill({response,body:(await response.text()).replace('name="studio-runtime" content="device"','name="studio-runtime" content="service"')});
    });
    await service.goto(url);
    await service.locator('#open-backup').click();
    assert.equal(await service.locator('#backup-actions').isVisible(),false);
    assert.match(await service.locator('#backup-info').innerText(),/服务端会话/);
    assert.deepEqual(errors,[]);
    console.log('PASS offline JSON round trip, draft and bill versions, FX and images, preview, 15 invalid files, existing/concurrent protection, atomic rollback, old bills and device-only scope');
  } finally {await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
