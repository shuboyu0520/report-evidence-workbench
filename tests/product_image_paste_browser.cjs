'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium,firefox,webkit}=require('playwright');
const baseline=process.env.PASTE_BASELINE==='1',engine=process.env.PASTE_BROWSER||'chromium';
async function screenshotBlob(page){
  return page.evaluate(async()=>{
    const c=document.createElement('canvas');c.width=880;c.height=390;
    const pen=c.getContext('2d');pen.fillStyle='white';pen.fillRect(0,0,c.width,c.height);pen.fillStyle='black';pen.font='bold 40px Arial';
    ['RIVER CAFE','Coffee  10.00','Meal    28.50','TOTAL AUD 38.50'].forEach((s,i)=>pen.fillText(s,54,70+i*80));
    return c.toDataURL('image/png').split(',')[1];
  });
}
async function eventPaste(locator,files,plain,html){
  return locator.evaluate((el,{files,plain,html})=>{
    const dt=new DataTransfer();
    for(const f of files){
      const bytes=f.large?new Uint8Array(15*1024*1024+1):Uint8Array.from(atob(f.bytes||''),c=>c.charCodeAt(0));
      dt.items.add(new File([bytes],f.name||'image.png',{type:f.type}));
    }
    if(plain!==undefined)dt.setData('text/plain',plain);
    if(html!==undefined)dt.setData('text/html',html);
    const event=new Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(event,'clipboardData',{value:dt});
    el.dispatchEvent(event);return event.defaultPrevented;
  },{files,plain,html});
}
async function pressPaste(page,field,kind,payload){
  if(engine!=='chromium')return eventPaste(field,kind==='text'?[]:[{bytes:payload,type:'image/png'}],kind==='text'?payload:undefined);
  await field.focus();
  await page.evaluate(async({kind,payload})=>{
    if(kind==='text')await navigator.clipboard.writeText(payload);
    else {
      const bytes=Uint8Array.from(atob(payload),c=>c.charCodeAt(0));
      await navigator.clipboard.write([new ClipboardItem({'image/png':new Blob([bytes],{type:'image/png'})})]);
    }
  },{kind,payload});
  await page.keyboard.press('Control+v');
}
async function run(){
  const browser=await ({chromium,firefox,webkit}[engine]).launch({executablePath:engine==='chromium'?process.env.CHROME_BIN:undefined,headless:true});
  const log={engine};
  try {
    const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',...(engine==='chromium'?{permissions:['clipboard-write']}:{})});
    for(const [type,url] of [['finance',process.argv[2]],['split',process.argv[3]]]){
      const finance=type==='finance',p=await ctx.newPage();p.setDefaultTimeout(15000);
      const posts=[],errors=[],external=[];p.on('request',r=>{
        if(r.method()==='POST')posts.push(r.url());
        if(/^https?:/.test(r.url()) && new URL(r.url()).origin!==new URL(url).origin)external.push(r.url());
      });p.on('pageerror',e=>errors.push(e.message));
      await p.addInitScript(()=>{
        window.qaClipboardReads=0;
        if(navigator.clipboard)for(const name of ['read','readText'])Object.defineProperty(navigator.clipboard,name,{value:()=>{window.qaClipboardReads++;throw Error('Unexpected programmatic clipboard read');}});
      });
      await p.goto(url);if(!finance)await p.locator('#open-receipt').click();
      const field=p.locator(finance?'#report-question':'#receipt-text'),status=p.locator(finance?'#report-source-status':'#receipt-status');
      const blob=await screenshotBlob(p);await field.fill(finance?'今年收入是多少？':'');
      await field.evaluate(e=>{window.qaPastes=[];e.addEventListener('paste',v=>queueMicrotask(()=>window.qaPastes.push({trusted:v.isTrusted,prevented:v.defaultPrevented})));});
      await pressPaste(p,field,'image',blob);
      await p.waitForFunction(()=>window.qaPastes.length>0);
      if(baseline){
        assert.equal(await p.locator(finance?'#report-ocr-review':'#receipt-preview').isVisible(),false);
        log[type]={paste:await p.evaluate(()=>window.qaPastes[0]),text:await field.inputValue(),feedback:await status.innerText()};await p.close();continue;
      }
      const review=p.locator(finance?'#report-ocr-text':'#receipt-text');
      await p.waitForFunction(id=>document.getElementById(id).value.includes('38.50'),finance?'report-ocr-text':'receipt-text',{timeout:120000});
      const recognized=await review.inputValue();assert.match(recognized,/38\.50/);
      const first=await p.evaluate(()=>window.qaPastes[0]);assert.equal(first.prevented,true);
      if(engine==='chromium')assert.ok(first.trusted);
      const jpg=await p.evaluate(async b=>{
        const image=new Image();image.src='data:image/png;base64,'+b;await image.decode();
        const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
        canvas.getContext('2d').drawImage(image,0,0);return canvas.toDataURL('image/jpeg').split(',')[1];
      },blob);
      const img={type:'image/png',bytes:blob},plain='保留已核对的 39.50';
      await review.fill(plain);
      if(finance)assert.equal(await field.inputValue(),'今年收入是多少？');
      for(const [files,other,pattern] of [[[img,img],undefined,/一张/],[[img],'另附文字',/分开/],[[{type:'application/pdf',bytes:'YWJj'}],undefined,/PNG/],[[{...img,large:true}],undefined,/15 MiB/],[[{type:'image/png'}],undefined,/为空/]]){
        assert.equal(await eventPaste(field,files,other),true);await status.getByText(pattern).waitFor();assert.equal(await review.inputValue(),plain);
      }
      assert.equal(await eventPaste(field,[],undefined,'<img src="https://invalid.example/missing.png">'),true);
      await status.getByText(/网页图片/).waitFor();assert.equal(await review.inputValue(),plain);
      assert.equal(await eventPaste(field,[img],undefined,'<p>还有正文</p><img src="x">'),true);await status.getByText(/分开/).waitFor();
      if(finance){
        assert.equal(await eventPaste(review,[img]),false);
        await eventPaste(field,[{type:'image/jpeg',bytes:jpg}]);await status.getByText(/还.*校对/).waitFor();
        assert.equal(await review.inputValue(),plain);
        await p.locator('#report-ocr-use').click();assert.equal(await field.inputValue(),'今年收入是多少？');
        assert.equal(await p.locator('#report-company').inputValue(),'');
        await field.fill('另一份材料也要问这个问题');await eventPaste(field,[{type:'image/jpeg',bytes:jpg}],undefined,'<!--StartFragment--><span><img src="https://invalid.example/wrapper.png"></span><!--EndFragment-->');
        await p.locator('#report-ocr-review').waitFor();assert.match(await review.inputValue(),/38\.50/);
        p.once('dialog',d=>d.dismiss());await p.locator('#report-ocr-use').click();assert.ok(await p.locator('#report-ocr-review').isVisible());
        p.once('dialog',d=>d.accept());await p.locator('#report-ocr-use').click();
        assert.equal(await field.inputValue(),'另一份材料也要问这个问题');assert.equal(await p.locator('#report-answer-card').isVisible(),false);
      } else {
        p.once('dialog',d=>d.dismiss());await eventPaste(field,[img]);await status.getByText(/保留当前票面/).waitFor();assert.equal(await review.inputValue(),plain);
        p.once('dialog',d=>d.accept());await eventPaste(field,[{type:'image/png',bytes:'YnJva2Vu'}]);
        await status.getByText(/原票面仍可继续核对/).waitFor();assert.equal(await review.inputValue(),plain);
        const webp=await p.evaluate(async b=>{
          const image=new Image();image.src='data:image/png;base64,'+b;await image.decode();
          const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
          canvas.getContext('2d').drawImage(image,0,0);const url=canvas.toDataURL('image/webp');return url.startsWith('data:image/webp')?url.split(',')[1]:null;
        },blob);
        const next=webp?{type:'image/webp',bytes:webp}:{type:'image/jpeg',bytes:jpg};
        p.once('dialog',d=>d.accept());await eventPaste(field,[next]);
        await p.waitForFunction(()=>document.getElementById('receipt-text').value.includes('38.50'),undefined,{timeout:120000});
        assert.match(await p.locator('#receipt-amount').innerText(),/AUD 38.50/);
        assert.equal(await p.locator('#draft').isVisible(),false);assert.equal(await p.locator('#ledger > details').count(),0);
      }
      await field.fill('已有');await field.focus();await field.evaluate(e=>e.setSelectionRange(e.value.length,e.value.length));
      await pressPaste(p,field,'text','文字');
      if(engine==='chromium')assert.equal(await field.inputValue(),'已有文字');
      assert.equal(await p.evaluate(()=>window.qaPastes.at(-1).prevented),false);
      const outside=p.locator(finance?'#report-ocr-text':'#expense-text');assert.equal(await eventPaste(outside,[img]),false);
      assert.deepEqual(posts,[]);assert.deepEqual(errors,[]);
      assert.deepEqual(external,[]);assert.equal(await p.evaluate(()=>window.qaClipboardReads),0);
      log[type]={firstPaste:first,recognizedAmount:'AUD 38.50',nativePlainPaste:engine==='chromium',automaticPostCount:posts.length,automaticSubmission:false,
        incorrectInputsRetained:7,previousReviewRetained:true,outsideNotIntercepted:true,externalRequests:0,programmaticClipboardReads:0};
      await p.close();
    }
    if(!baseline && engine==='chromium'){
      for(const [type,url] of [['finance',process.argv[2]],['split',process.argv[3]]]){
        const finance=type==='finance';
        const warm=await browser.newContext({permissions:['clipboard-write'],serviceWorkers:'allow'}),page=await warm.newPage();
        await page.goto(url);await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),undefined,{timeout:60000});
        const image=await screenshotBlob(page),field=page.locator(finance?'#report-question':'#receipt-text');
        for(const offline of [false,true]){
          if(offline){await warm.setOffline(true);await page.reload();}
          if(!finance)await page.locator('#open-receipt').click();
          await pressPaste(page,field,'image',image);
          await page.waitForFunction(id=>document.getElementById(id).value.includes('38.50'),finance?'report-ocr-text':'receipt-text',{timeout:60000});
          await page.locator(finance?'#report-ocr-cancel':'#close-receipt').click();
        }
        log[type].warmOfflineShortcut='AUD 38.50';await warm.close();
      }
    }
    console.log(JSON.stringify(log,null,2));if(process.env.PASTE_LOG)await fs.writeFile(process.env.PASTE_LOG,JSON.stringify(log,null,2));
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
