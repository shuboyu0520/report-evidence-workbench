'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {chromium}=require('playwright');

async function run(){
  const url=process.argv[2];if(!url)throw Error('Pass the local splitagent.html URL.');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'split-backup-fallback-'));
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  async function page(){
    const ctx=await browser.newContext({serviceWorkers:'block',acceptDownloads:true,viewport:{width:390,height:844}});
    const tab=await ctx.newPage();tab.setDefaultTimeout(30000);await tab.goto(url);await tab.locator('#add-first-member').waitFor();
    return tab;
  }
  async function signature(tab) {
    return tab.evaluate(async()=>{
      const b=await SplitDevice.snapshot();delete b.exportedAt;
      async function digest(text) {
        const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
        return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
      }
      const all=[...b.entries.map(e=>e.receipt?.image),b.saved.draft?.data?.receipt?.image].filter(Boolean);
      return {entries:b.entries.length,photoCount:all.length,data:await digest(JSON.stringify(b,(k,v)=>k==='image'?undefined:v)),
        all:await digest(JSON.stringify(b)),version:b.version,repayments:b.repayments.length,
        draft:b.saved.draft.data.receipt.source,status:b.entries.filter(e=>e.statusHistory).map(e=>e.statusHistory.map(s=>s.action))};
    });
  }
  try{
    const p=await page();
    await p.evaluate(async()=>{
      const a=await SplitDevice.saveMember(null,{name:'组织者'}),b=await SplitDevice.saveMember(null,{name:'参与者'}),ex=await SplitDevice.saveMember(null,{name:'已离开的成员'});
      await SplitDevice.saveMember(ex,{active:false});
      // Repeated copies of the same genuine JPEG are intentional in this capacity test.
      const canvas=document.createElement('canvas');canvas.width=370;canvas.height=380;
      const g=canvas.getContext('2d'),pix=g.createImageData(canvas.width,canvas.height);let seed=414;
      for(let j=0;j<pix.data.length;j+=4){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const grey=seed>>>24;
        pix.data[j]=grey;pix.data[j+1]=grey;pix.data[j+2]=grey;pix.data[j+3]=255;}
      g.putImageData(pix,0,0);g.fillStyle='white';g.fillRect(32,120,300,90);g.fillStyle='black';g.font='24px Arial';g.fillText('FARE CNY 12.01',70,170);
      const img=canvas.toDataURL('image/jpeg',.62);if(img.length>100000)throw Error('Oversized fixture JPEG');
      const data={amount:'12.01',currency:'CNY',payer:a.id,people:[a.id,b.id],description:'出行账单',
        split_mode:'items',split_values:{},items:[{description:'主餐',amount:'14.01',people:[a.id,b.id]},{description:'折扣',amount:'-2.00',people:[a.id,b.id]}],
        fx:{currency:'USD',rate:'1.45',date:null,source:'manual'},receipt:{source:'FARE CNY 12.01',amount:'12.01',currency:'CNY',image:img}};
      await SplitDevice.saveEntry('fee-kept',data);await SplitDevice.saveEntry('fee-voided',data);
      await SplitDevice.setExpenseStatus('fee-voided',1,'void');await SplitDevice.setExpenseStatus('fee-kept',1,'void');
      await SplitDevice.setExpenseStatus('fee-kept',2,'restore');
      const state=await SplitDevice.snapshot();
      await SplitDevice.recordRepayment('paid',b.id,a.id,'USD',1,SplitDevice.repaymentState(state.entries,[],'USD',state.members));
      await SplitDevice.writeDraft(0,{id:'draft-with-picture',text:'草稿',data,note:'保留明细和凭证文字',trace:[]});
      let i=0,total=new Blob([JSON.stringify(await SplitDevice.snapshot())]).size;
      window.fillBytes=async target=>{
        while(total<target){const e=await SplitDevice.saveEntry('rep-'+String(++i).padStart(5,'0'),data);
          total+=new Blob([JSON.stringify(e)]).size+1;}
        return total;
      };
    });
    const near=await p.evaluate(()=>window.fillBytes(63*1024*1024));
    await p.locator('#open-backup').click();
    const fullEvent=p.waitForEvent('download');await p.locator('#save-backup').click();const full=await fullEvent;
    const fullPath=path.join(dir,'full.json');await full.saveAs(fullPath);
    assert.equal((await fs.stat(fullPath)).size,near);
    const fullSig=await signature(p),dest=await page();
    await dest.locator('#open-backup').click();await dest.locator('#backup-file').setInputFiles(fullPath);
    await dest.locator('#restore-backup').click();await dest.locator('#backup-message').getByText(/账本已恢复/).waitFor();
    assert.deepEqual(await signature(dest),fullSig);await dest.context().close();
    await p.locator('#close-backup').click();const largeBytes=await p.evaluate(()=>window.fillBytes(65*1024*1024));
    const source=await signature(p);
    await p.locator('#open-backup').click();let downloadCount=0;p.on('download',()=>downloadCount++);
    await p.locator('#save-backup').click();await p.locator('#save-ledger-only').waitFor();
    assert.match(await p.locator('#backup-message').innerText(),/64 MiB/);assert.equal(downloadCount,0);
    assert.equal(await p.locator('#save-ledger-only').evaluate(e=>e===document.activeElement),true);
    const liteEvent=p.waitForEvent('download');await p.locator('#save-ledger-only').click();
    const lite=await liteEvent;assert.match(lite.suggestedFilename(),/不含票图/);
    const litePath=path.join(dir,'ledger-only.json');await lite.saveAs(litePath);
    const moved=await page();await moved.locator('#open-backup').click();await moved.locator('#backup-file').setInputFiles(litePath);
    await moved.locator('#restore-backup').waitFor();
    const totals=await moved.locator('#backup-totals').innerText();assert.ok(totals.includes('USD '+((source.entries-1)*1741/100).toFixed(2)));
    assert.match(await moved.locator('#backup-counts').innerText(),/无票图/);
    await moved.locator('#restore-backup').click();
    await moved.locator('#backup-message').getByText(/账本已恢复/).waitFor();
    const after=await signature(moved);assert.equal(after.photoCount,0);assert.equal(after.data,source.data);
    assert.deepEqual(await signature(p),source);assert.equal(source.repayments,1);assert.equal(source.version,3);
    assert.deepEqual(source.status,[['void','restore'],['void']]);
    const measured={nearLimit:{bytes:near,entries:fullSig.entries,photos:fullSig.photoCount,fullHash:fullSig.all},
      overLimit:{bytes:largeBytes,entries:source.entries,originalPhotos:source.photoCount,liteBytes:(await fs.stat(litePath)).size,
        restoredPhotos:after.photoCount,preservedDataHash:after.data,totals,repayments:source.repayments,status:source.status,sourceUntouched:true}};
    console.log(JSON.stringify(measured,null,2));
    if(process.env.SPLIT_FALLBACK_LOG)await fs.writeFile(process.env.SPLIT_FALLBACK_LOG,JSON.stringify(measured,null,2));
  }finally{
    await browser.close();
    if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('split-backup-fallback-'))await fs.rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:120});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
