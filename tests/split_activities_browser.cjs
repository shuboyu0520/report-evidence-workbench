'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require('playwright');

async function run() {
  const url=process.argv[2];if(!url)throw Error('Pass the URL of splitagent.html.');
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'split-activities-qa-'));
  const launch=()=>chromium.launchPersistentContext(profile,{headless:true,executablePath:process.env.CHROME_BIN,
    viewport:{width:390,height:844},serviceWorkers:'block',acceptDownloads:true});
  let context;
  const errors=[];
  const ready=p=>p.waitForFunction(()=>!document.getElementById('parse')?.disabled && !!document.getElementById('parse'));
  const snapshot=p=>p.evaluate(async()=>{const {exportedAt,...data}=await SplitDevice.snapshot();return data;});
  const newPage=async(ctx,href)=>{const p=await ctx.newPage();p.on('pageerror',err=>errors.push(err.message));await p.goto(href);await ready(p);return p;};
  const menu=p=>p.locator('#open-activities').click();
  async function waitBook(p,name) {await p.locator('#wallet-title').getByText(name,{exact:true}).waitFor();await ready(p);}
  try {
    context=await launch();
    const p=context.pages()[0];p.on('pageerror',err=>errors.push(err.message));
    await p.goto(new URL('studio/split-tools.js',url).href);
    await p.evaluate(()=>new Promise((resolve,reject)=>{
      const req=indexedDB.open('split-studio-v1',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('entries',{keyPath:'id'}).add({
        id:'same-id',description:'原账车费',amount:'20.00',currency:'AUD',payer:11,people:[11,12]});
      req.onsuccess=()=>{req.result.close();resolve();};req.onerror=()=>reject(req.error);
    }));
    await p.evaluate(()=>sessionStorage.setItem('split-studio-draft-v1-device',JSON.stringify({
      id:'legacy-tab',text:'',data:{description:'旧标签页未保存',amount:'',currency:'AUD',payer:null,people:[],split_mode:'',split_values:{}},note:'待填写',trace:[],dirty:true})));
    await p.goto(url);await ready(p);
    assert.equal(new URL(p.url()).searchParams.get('book'),'main');
    assert.equal(await p.locator('#description').inputValue(),'旧标签页未保存');
    const old=await newPage(context,p.url());
    await old.locator('#manual').click();await old.locator('#description').fill('旧标签后来确认');
    await old.locator('#amount').fill('12');await old.locator('#payer').selectOption('11');
    await old.locator('#participants').getByRole('button',{name:'选全组'}).click();await old.locator('#split-mode').selectOption('equal');
    await menu(p);await p.locator('#activity-name').fill('周末徒步');
    p.once('dialog',d=>d.dismiss());await p.locator('#create-activity button').click();
    assert.equal((await p.evaluate(()=>SplitActivities.list())).length,1);
    assert.equal(await p.locator('#description').inputValue(),'旧标签页未保存');
    p.once('dialog',d=>d.accept());await p.locator('#create-activity button').click();await waitBook(p,'周末徒步');
    const tripId=new URL(p.url()).searchParams.get('book');assert.notEqual(tripId,'main');
    assert.equal((await snapshot(p)).members.length,0);assert.equal(await p.locator('#draft').isVisible(),false);
    await old.locator('#confirm').click();await old.locator('#ledger').getByText('旧标签后来确认',{exact:true}).waitFor();
    assert.equal((await snapshot(p)).entries.length,0);
    await p.evaluate(async()=>{
      const a=await SplitDevice.saveMember(null,{name:'徒步甲'}),b=await SplitDevice.saveMember(null,{name:'徒步乙'});
      await SplitDevice.saveEntry('same-id',{description:'山间车票',amount:'42',currency:'AUD',payer:b.id,people:[a.id,b.id],split_mode:'equal',split_values:{}});
      await SplitDevice.writeDraft(0,{id:'trip-draft',text:'',data:{description:'备用草稿',amount:'',currency:'AUD',people:[],payer:null,split_mode:'',split_values:{}},trace:[],note:'待填写',dirty:false});
    });
    await p.reload();await ready(p);
    assert.equal(await p.locator('#saved-title').innerText(),'备用草稿');
    await p.locator('#open-statement').click();
    assert.match(await p.locator('#statement-text').inputValue(),/徒步甲 → 徒步乙 AUD 21.00/);
    assert.doesNotMatch(await p.locator('#statement-text').inputValue(),/原账|小林|小周/);
    await p.locator('#close-statement').click();
    await old.reload();await ready(old);
    const original=await snapshot(old);
    assert.equal(original.entries.length,2);assert.equal(original.saved.draft,null);
    assert.equal(original.entries.find(r=>r.id==='same-id').description,'原账车费');
    const same=await newPage(context,p.url());
    await menu(same);await same.locator('.activity-rename summary').click();await same.locator('#renamed-activity').fill('另外的命名');
    await menu(p);await p.locator('.activity-rename summary').click();await p.locator('#renamed-activity').fill('杭州周末');
    await p.locator('#rename-activity button').click();await waitBook(p,'杭州周末');
    await same.locator('#rename-activity button').click();
    await same.locator('#activity-message').getByText(/另一窗口/).waitFor();
    assert.equal(await same.locator('#wallet-title').innerText(),'杭州周末');
    await same.close();
    await p.locator('#activity-name').fill('  小组账本  ');await p.locator('#create-activity button').click();
    await p.locator('#activity-message').getByText(/同名/).waitFor();
    if(process.env.SPLIT_ACTIVITIES_SCREENSHOT)await p.screenshot({path:process.env.SPLIT_ACTIVITIES_SCREENSHOT});
    await p.locator('#close-activities').click();
    await old.locator('#open-backup').click();
    const dl=old.waitForEvent('download');await old.locator('#save-backup').click();
    const bytes=await fs.readFile(await (await dl).path());
    await p.locator('#open-backup').click();
    await p.locator('#backup-file').setInputFiles({name:'SplitAgent-账本-2026-12-04.json',mimeType:'application/json',buffer:bytes});
    await p.locator('#backup-preview').waitFor();
    assert.equal(await p.locator('#restore-backup').isDisabled(),true);
    await p.locator('#import-activity-name').fill('原账副本');await p.locator('#import-activity button').click();
    await waitBook(p,'原账副本');
    assert.deepEqual(await snapshot(p),original);
    assert.deepEqual(await snapshot(old),original);
    const importedId=new URL(p.url()).searchParams.get('book');
    await context.close();context=await launch();
    const reopened=await newPage(context,url);await waitBook(reopened,'原账副本');
    assert.equal(new URL(reopened.url()).searchParams.get('book'),importedId);
    await menu(reopened);await reopened.locator('#activity-list').selectOption(tripId);
    await reopened.locator('#switch-activity button').click();await waitBook(reopened,'杭州周末');
    const trip=await snapshot(reopened);
    assert.deepEqual(trip.members.map(m=>m.name),['徒步甲','徒步乙']);
    assert.equal(trip.entries[0].description,'山间车票');assert.equal(trip.saved.draft.id,'trip-draft');
    // A missing foreign book must stay read-only until the user chooses a local one.
    const foreign=await context.newPage();
    await foreign.goto(url+'?book=not-on-this-device');await foreign.locator('#split-status a').waitFor();
    assert.equal(await foreign.locator('#parse').isDisabled(),true);
    await foreign.locator('#split-status a').click();await waitBook(foreign,'杭州周末');
    const concurrent=await Promise.allSettled([reopened,foreign].map(tab=>tab.evaluate(()=>SplitActivities.save('同一个活动'))));
    assert.deepEqual(concurrent.map(r=>r.status).sort(),['fulfilled','rejected']);
    assert.deepEqual(errors,[]);
    console.log('PASS legacy IDB and tab draft, cancelled switch, scoped writes & ID collisions, independent drafts/balances, duplicate creation and rename race, real backup import into new activity, persistent browser restart and foreign link recovery');
  } finally {
    if(context)await context.close();
    if(path.dirname(profile)===os.tmpdir() && path.basename(profile).startsWith('split-activities-qa-'))await fs.rm(profile,{force:true,recursive:true,maxRetries:5,retryDelay:120});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
