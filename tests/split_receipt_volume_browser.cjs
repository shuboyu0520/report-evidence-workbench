'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {chromium}=require('playwright');

const MiB=1024*1024;
const hash=v=>createHash('sha256').update(v).digest('hex');
async function main(){
  const url=process.argv[2];if(!url)throw Error('Pass a locally served splitagent.html URL.');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'split-receipt-volume-'));
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  const results={};
  async function newDevice(){
    const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:true,viewport:{width:390,height:844}});
    const page=await context.newPage();page.setDefaultTimeout(18000);await page.goto(url);
    await page.locator('#add-first-member').waitFor();return page;
  }
  try{
    const src=await newDevice();console.log('Isolated source ledger ready.');
    await src.evaluate(async()=>{
      await SplitDevice.saveMember(null,{name:'同行甲'});await SplitDevice.saveMember(null,{name:'同行乙'});
      const c=document.createElement('canvas');c.width=640;c.height=750;
      const g=c.getContext('2d',{willReadFrequently:true});
      const bg=g.createImageData(c.width,c.height);let seed=80871;
      for(let i=0;i<bg.data.length;i+=4){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        const v=154+(seed>>>24)%90;bg.data[i]=v;bg.data[i+1]=v;bg.data[i+2]=v;bg.data[i+3]=255;
      }
      window.ticketFile=async i=>{
        g.putImageData(bg,0,0);g.fillStyle='#fff';g.fillRect(50,72,540,558);
        g.fillStyle='#191919';g.font='bold 34px Arial';g.fillText('TRAVEL CAFE',80,149);
        g.font='26px Arial';for(const [n,line] of ['RECEIPT '+String(i).padStart(5,'0'),'Coffee      6.00','Lunch      14.00','TOTAL AUD 20.00'].entries())g.fillText(line,80,226+86*n);
        const blob=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',.88));
        return new File([blob],'ticket-'+i+'.jpg',{type:'image/jpeg'});
      };
      window.volume={index:0,estimated:0,first:null,last:null,min:Infinity,max:0,ocr:[]};
      window.addUntil=async target=>{
        const s=window.volume;
        while(s.estimated<target){
          const i=++s.index,f=await window.ticketFile(i);
          let img='',source='TOTAL AUD 20.00';
          if(i<=2){
            const output=await DocumentOCR.recognize(f,null,{withImage:true});
            if(!/20[.,]00/.test(output.text))throw Error('Missing actual OCR total: '+output.text);
            source=output.text.slice(0,280);img=output.image;s.ocr.push(source);
          }else{
            const stop=new AbortController();
            // Only exercise the real thumbnail stage for the bulk; no OCR workers are needed once cancelled.
            if(i===3)window.Tesseract.createWorker=()=>Promise.reject(new DOMException('Bulk preview only','AbortError'));
            try{await DocumentOCR.recognize(f,null,{withImage:true,signal:stop.signal,onImage:v=>{img=v;stop.abort();}});}
            catch(error){if(error.name!=='AbortError')throw error;}
          }
          if(!img.startsWith('data:image/jpeg;base64,')||img.length>100000)throw Error('Invalid thumbnail');
          const entry=await SplitDevice.saveEntry('ticket-'+String(i).padStart(5,'0'),{description:'合成车餐 '+i,
            amount:'20.00',currency:'AUD',payer:i%2?1:2,people:[1,2],split_mode:'equal',split_values:{},
            receipt:{source,amount:'20.00',currency:'AUD',image:img}});
          s.estimated+=new Blob([JSON.stringify(entry)]).size+1;
          s.min=Math.min(s.min,img.length);s.max=Math.max(s.max,img.length);s.first??=img;s.last=img;
          if(i>1600)throw Error('Receipt source does not reach test threshold.');
        }
        return {records:s.index,minThumbnail:s.min,maxThumbnail:s.max,different:s.first!==s.last,ocr:s.ocr.length};
      };
    });
    // Exercise the real upload control with separately encoded JPEG files as well as the full OCR calls below.
    const uploaded=[];
    for(const i of [4000,4001]){
      const file=path.join(dir,'scan-'+i+'.jpg');
      const bytes=Buffer.from(await src.evaluate(async i=>{
        const f=await window.ticketFile(i);return await new Promise(resolve=>{
          const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.readAsDataURL(f);
        });
      },i),'base64');
      await fs.writeFile(file,bytes);
      await src.locator('#open-receipt').click();
      await src.locator('#receipt-camera').setInputFiles(file);
      await src.waitForFunction(()=>document.querySelector('#cancel-receipt-scan').hidden &&
        document.querySelector('#receipt-status').textContent.trim(),null,{timeout:90000});
      const recognized=await src.locator('#receipt-text').inputValue();
      console.log('JPEG',i,'recognized as',JSON.stringify(recognized.slice(0,120)));
      assert.match(recognized,/20[.,]\s*00/,await src.locator('#receipt-status').innerText());
      await src.keyboard.press('Escape');uploaded.push(hash(bytes));
    }
    assert.notEqual(uploaded[0],uploaded[1]);results.uploadedJPEGs=uploaded.length;console.log('Uploaded two distinct receipts.');
    results.below=await src.evaluate(async n=>window.addUntil(n),Math.floor(15.3*MiB));
    await src.locator('#open-backup').click();
    const pending=src.waitForEvent('download');await src.locator('#save-backup').click();
    const below=await fs.readFile(await (await pending).path());results.below.bytes=below.length;console.log('Downloaded',below.length,'bytes from',results.below.records,'receipts.');
    const payload=JSON.parse(below);
    assert.equal(payload.entries.length,results.below.records);
    const originals=payload.entries.map(x=>hash(x.receipt.image));assert.equal(new Set(originals).size,originals.length);
    const tempfile=path.join(dir,'actual-backup.json');await fs.writeFile(tempfile,below);
    await src.locator('#close-backup').click();
    results.above=await src.evaluate(async n=>window.addUntil(n),Math.floor(17.3*MiB));
    await src.locator('#open-backup').click();
    const maybeDownload=src.waitForEvent('download',{timeout:4000}).catch(()=>null);
    await src.locator('#save-backup').click();
    await src.waitForFunction(()=>/上限|已生成|超过/.test(document.querySelector('#backup-message').textContent));
    results.above.message=await src.locator('#backup-message').innerText();
    results.above.bytes=await src.evaluate(async()=>new Blob([JSON.stringify(await SplitDevice.snapshot())]).size);
    const actual=await maybeDownload;
    const over=actual?await fs.readFile(await actual.path()):null;
    results.above.downloaded=over?.length||0;
    console.log('Above old limit:',JSON.stringify(results.above));
    const baseline=process.env.SPLIT_VOLUME_BASELINE==='1';
    if(baseline){assert.equal(over,null);assert.match(results.above.message,/16 MiB/);}
    else {assert.equal(over.length,results.above.bytes);assert.deepEqual(JSON.parse(over).entries.slice(0,payload.entries.length),payload.entries);}
    const chosen=over||below, allEntries=JSON.parse(chosen).entries;
    await fs.writeFile(tempfile,chosen);
    // Chromium enforces its CDP storage quota on an on-disk profile. Its memory-only incognito backend skips this check.
    const openDisk=key=>chromium.launchPersistentContext(path.join(dir,key),{headless:true,executablePath:process.env.CHROME_BIN,
      serviceWorkers:'block',acceptDownloads:true,viewport:{width:390,height:844}});
    let disk=await openDisk('target-profile');
    let dest;
    try{
    dest=await disk.newPage();await dest.goto(url);await dest.locator('#add-first-member').waitFor();
    const initial=await dest.evaluate(async()=>{
      await SplitDevice.saveMember(null,{name:'原账甲'});await SplitDevice.saveMember(null,{name:'原账乙'});
      await SplitDevice.saveEntry('old-ride',{description:'保留的车费',amount:'8.51',currency:'CNY',payer:1,people:[1,2],split_mode:'equal',split_values:{}});
      const original=await SplitDevice.snapshot(), empty=await SplitActivities.save('待恢复的本机活动');
      const target=new URL(location.href);target.searchParams.set('book',empty.id);
      return {original:original.entries,empty:target.href};
    });
    await dest.goto(initial.empty);await dest.locator('#add-first-member').waitFor();
    await disk.close();disk=await openDisk('target-profile');dest=await disk.newPage();
    const client=await disk.newCDPSession(dest),origin=new URL(url).origin;
    // Set the quota *before any page opens this origin*, avoiding Chromium's cached write allowance.
    await client.send('Storage.overrideQuotaForOrigin',{origin,quotaSize:512*1024});
    await dest.goto(initial.empty);await dest.locator('#add-first-member').waitFor();
    await dest.locator('#open-backup').click();await dest.locator('#backup-file').setInputFiles(tempfile);
    await dest.locator('#restore-backup').waitFor();
    const quota=await client.send('Storage.getUsageAndQuota',{origin});
    assert.equal(quota.quota,512*1024);assert.equal(quota.overrideActive,true);
    await dest.locator('#restore-backup').click();
    await dest.waitForFunction(()=>!document.querySelector('#close-backup').disabled && !/请核对/.test(document.querySelector('#backup-message').textContent));
    results.quota={mode:'native Chrome IndexedDB quota on persistent profile',quota:quota.quota,message:await dest.locator('#backup-message').innerText()};
    const after=await dest.evaluate(async()=>{const s=await SplitDevice.snapshot();return [s.members.length,s.entries.length,s.saved.version];});
    console.log('Native transaction:',JSON.stringify(results.quota),after);
    const preserve=await disk.newPage();await preserve.goto(new URL('?book=main',url).href);
    assert.deepEqual(after,[0,0,0]);assert.deepEqual(await preserve.evaluate(async()=>(await SplitDevice.snapshot()).entries),initial.original);
    results.quota.rolledBack=true;results.quota.otherLedgerRetained='CNY 8.51';
    await client.send('Storage.overrideQuotaForOrigin',{origin});
    if(baseline){await dest.locator('#backup-file').setInputFiles(tempfile);}
    else {assert.equal(await dest.locator('#restore-backup').isEnabled(),true);assert.match(results.quota.message,/存储|空间/);}
    await dest.locator('#restore-backup').click();
    await dest.locator('#backup-message').getByText(/账本已恢复/).waitFor({timeout:45000});
    const check=await dest.evaluate(async()=>{
      const b=await SplitDevice.snapshot(),buf=new TextEncoder().encode(JSON.stringify(b.entries));
      return {records:b.entries.length,totals:SplitBackup.inspect(b).totals,hash:[...new Uint8Array(await crypto.subtle.digest('SHA-256',buf))].map(v=>v.toString(16).padStart(2,'0')).join('')};
    });
    assert.equal(check.hash,hash(JSON.stringify(allEntries)));assert.deepEqual(check.totals,['AUD '+(check.records*20).toFixed(2)]);
    results.quota.retry=check;
    if(!baseline){
      await disk.close();disk=await openDisk('new-book-profile');dest=await disk.newPage();await dest.goto(url);
      await dest.locator('#add-first-member').waitFor();await dest.evaluate(()=>SplitDevice.saveMember(null,{name:'保留成员'}));
      await disk.close();disk=await openDisk('new-book-profile');dest=await disk.newPage();
      const second=await disk.newCDPSession(dest);await second.send('Storage.overrideQuotaForOrigin',{origin,quotaSize:512*1024});
      await dest.goto(url);await dest.locator('#open-backup').click();await dest.locator('#backup-file').setInputFiles(tempfile);
      await dest.locator('#import-activity-name').fill('找回的旅行账');await dest.locator('#import-activity button').click();
      await dest.locator('#backup-message').getByText(/存储空间不足/).waitFor();
      const reserved=await dest.evaluate(async()=>(await SplitActivities.list()).find(row=>row.name==='找回的旅行账')?.id);
      assert.ok(reserved);assert.equal(await dest.evaluate(async()=>(await SplitDevice.snapshot()).members[0].name),'保留成员');
      await second.send('Storage.overrideQuotaForOrigin',{origin});await dest.locator('#import-activity button').click();
      await dest.locator('#wallet-title').getByText('找回的旅行账').waitFor();
      assert.equal(new URL(dest.url()).searchParams.get('book'),reserved);
      assert.equal(await dest.evaluate(async()=>(await SplitActivities.list()).length),2);
      assert.equal(await dest.evaluate(async()=>(await SplitDevice.snapshot()).entries.length),check.records);
      results.quota.newActivityRetry='same reserved activity, original activity preserved';
    }
    console.log(JSON.stringify(results,null,2));
    if(process.env.SPLIT_VOLUME_LOG)await fs.writeFile(process.env.SPLIT_VOLUME_LOG,JSON.stringify(results,null,2));
    }finally{await disk.close();}
  } finally {
    await browser.close();
    if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('split-receipt-volume-'))await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:120});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
