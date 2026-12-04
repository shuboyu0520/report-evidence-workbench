'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

// Supply the URL of locally served splitagent.html. A Chinese font is needed to draw the synthetic ticket.
async function fixture(page, language, angle=0) {
  const data=await page.evaluate(({language,angle})=>{
    const source=document.createElement('canvas');
    source.width=840;source.height=530;
    const ink=source.getContext('2d');
    ink.fillStyle='#fff';ink.fillRect(0,0,source.width,source.height);
    ink.fillStyle='#141414';ink.font='36px "Microsoft YaHei", "Noto Sans CJK SC", Arial, sans-serif';
    const tickets={
      zh:['测试餐厅','消费小票','面条   20.00','果汁   18.50','实付 CNY 38.50'],
      en:['TEST CAFE','SALES RECEIPT','Noodles   20.00','Juice   18.50','TOTAL AUD 38.50'],
      partial:['TEST CAFE','Noodles   20.00','Juice   18.50'],
      empty:[],
    };
    tickets[language].forEach((line,i)=>ink.fillText(line,70,80+82*i));
    const turned=document.createElement('canvas');
    const sideways=angle%180!==0;
    turned.width=sideways?source.height:source.width;
    turned.height=sideways?source.width:source.height;
    const context=turned.getContext('2d');
    context.translate(turned.width/2,turned.height/2);context.rotate(angle*Math.PI/180);
    context.drawImage(source,-source.width/2,-source.height/2);
    return turned.toDataURL('image/png').split(',')[1];
  },{language,angle});
  return {name:language+angle+'.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')};
}

async function openReceipt(context,url) {
  const page=await context.newPage();
  page.setDefaultTimeout(60000);
  await page.goto(url);
  await page.locator('#open-receipt').click();
  return page;
}

async function scan(page,photo,input='receipt-camera') {
  await page.locator('#'+input).setInputFiles(photo);
  await page.waitForFunction(()=>document.querySelector('#cancel-receipt-scan').hidden && document.querySelector('#receipt-status').textContent);
  return {
    text:await page.locator('#receipt-text').inputValue(),
    total:await page.locator('#receipt-amount').textContent(),
    note:await page.locator('#receipt-status').textContent(),
  };
}

async function run(url) {
  if(!url) throw Error('Pass a locally served splitagent.html URL.');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  const settings={viewport:{width:390,height:844},serviceWorkers:'block'};
  try {
    const lab=await browser.newContext(settings);
    const page=await openReceipt(lab,url);
    const errors=[],remotePosts=[];
    page.on('pageerror',e=>errors.push(e.message));
    lab.on('request',request=>{ if(request.method()!=='GET') remotePosts.push(request.method()+' '+request.url()); });
    const en=await fixture(page,'en'), zh=await fixture(page,'zh'), turned=await fixture(page,'en',180);
    for(const [name,photo,want] of [
      ['English',en,'AUD 38.50'],['中文',zh,'CNY 38.50'],
      ['clockwise',await fixture(page,'en',90),'AUD 38.50'],
      ['anticlockwise',await fixture(page,'zh',270),'CNY 38.50'],['upside-down',turned,'AUD 38.50'],
    ]) {
      const got=await scan(page,photo);
      assert.equal(got.total,want,name+' '+JSON.stringify(got));
      assert.match(got.text,/20\.00/);assert.match(got.text,/18\.50/);
      assert.match(got.note,/与票面核对/);
      console.log(name,JSON.stringify(got));
      if(name==='anticlockwise' && process.env.SPLIT_QA_DIR) {
        await page.locator('#receipt-dialog').screenshot({path:path.join(process.env.SPLIT_QA_DIR,'receipt-turned-verified.png')});
      }
    }
    const partial=await scan(page,await fixture(page,'partial'));
    assert.match(partial.text,/20\.00/);assert.equal(partial.total,'');assert.match(partial.note,/补全/);
    console.log('item prices without printed total',JSON.stringify(partial));
    const blank=await scan(page,await fixture(page,'empty'));
    assert.equal(blank.text,'');assert.equal(blank.total,'');assert.match(blank.note,/没读到文字/);
    console.log('blank',blank.note);
    const large=await scan(page,{name:'oversize.png',mimeType:'image/png',buffer:Buffer.alloc(15*1024*1024+1)});
    assert.match(large.note,/15 MiB/);assert.equal(large.total,'');
    console.log('size limit',large.note);
    const damaged=await scan(page,{name:'corrupt.png',mimeType:'image/png',buffer:Buffer.from('invalid fixture')});
    assert.match(damaged.note,/图片无法读取/);assert.equal(damaged.total,'');
    assert.equal(await page.locator('#receipt-preview').isVisible(),false);
    console.log('unreadable image',damaged.note);

    // Cancel an actual running Tesseract worker, then verify the next source is independent.
    await page.locator('#receipt-camera').setInputFiles(turned);
    await page.waitForFunction(()=>/正在识别文字|检查票面方向/.test(document.querySelector('#receipt-status').textContent));
    const worker=page.workers().find(w=>w.url().includes('vendor/ocr/worker.min.js'));
    assert.ok(worker,'Tesseract worker was not running');
    const stopped=worker.waitForEvent('close');
    await page.locator('#cancel-receipt-scan').click();
    await stopped;
    assert.equal(await page.locator('#receipt-text').evaluate(e=>document.activeElement===e),true);
    await page.locator('#receipt-text').fill('TOTAL USD 7.25');
    assert.equal(await page.locator('#receipt-amount').textContent(),'USD 7.25');

    await page.locator('#receipt-camera').setInputFiles(turned);
    await page.waitForFunction(()=>!document.querySelector('#cancel-receipt-scan').hidden);
    const next=await scan(page,zh,'receipt-image');
    assert.equal(next.total,'CNY 38.50');
    await page.locator('#receipt-camera').setInputFiles(turned);
    await page.waitForFunction(()=>/正在识别文字|检查票面方向/.test(document.querySelector('#receipt-status').textContent));
    await page.locator('#receipt-text').fill('TOTAL USD 7.25');
    assert.equal(await page.locator('#cancel-receipt-scan').isVisible(),false);
    assert.equal(await page.locator('#receipt-amount').textContent(),'USD 7.25');

    await page.locator('#receipt-camera').setInputFiles(turned);
    await page.waitForFunction(()=>/正在识别文字|检查票面方向/.test(document.querySelector('#receipt-status').textContent));
    const closing=page.workers().find(w=>w.url().includes('vendor/ocr/worker.min.js')).waitForEvent('close');
    await page.keyboard.press('Escape');
    await closing;
    assert.equal(await page.locator('#receipt-dialog').isVisible(),false);
    await page.locator('#open-receipt').click();
    assert.equal(await page.locator('#receipt-text').inputValue(),'');
    assert.equal(await page.locator('#receipt-status').textContent(),'');
    console.log('cancel, replace, manual editing, Escape and worker termination verified');
    assert.deepEqual(errors,[]);assert.deepEqual(remotePosts,[]);

    const fresh=await browser.newContext(settings);
    const first=await openReceipt(fresh,url);
    await fresh.setOffline(true);
    const unavailable=await scan(first,en);
    assert.match(unavailable.note,/联网/);assert.equal(unavailable.total,'');
    if(process.env.SPLIT_QA_DIR) {
      await first.locator('#receipt-dialog').screenshot({path:path.join(process.env.SPLIT_QA_DIR,'receipt-first-offline.png')});
    }
    await first.locator('#receipt-text').fill('TOTAL AUD 38.50');
    await first.locator('#receipt-to-draft').click();
    assert.equal(await first.locator('#amount').inputValue(),'38.50');
    assert.equal(await first.locator('#currency').inputValue(),'AUD');
    assert.equal(await first.locator('#total').textContent(),'AUD 0.00');
    await fresh.setOffline(false);
    await first.locator('#draft-receipt').click();
    assert.ok((await first.locator('#receipt-preview').getAttribute('src'))?.startsWith('data:image/'));
    assert.equal((await scan(first,zh)).total,'CNY 38.50');
    console.log('cold offline / manual draft / reconnect',unavailable.note);
    await fresh.close();

    const finance=await lab.newPage();
    await finance.goto(new URL('evidence-review.html',url).href);
    await finance.locator('#report-photo').setInputFiles(en);
    await finance.locator('#report-ocr-review').waitFor({timeout:60000});
    assert.match(await finance.locator('#report-ocr-text').inputValue(),/TOTAL AUD 38\.50/);
    await finance.locator('#report-ocr-cancel').click();
    assert.equal(await finance.locator('#report-ocr-review').isVisible(),false);
    console.log('financial screenshot text review/cancel verified');
    await lab.close();

    const warm=await browser.newContext({...settings,serviceWorkers:'allow'});
    const installed=await openReceipt(warm,url);
    await installed.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),{},{timeout:60000});
    assert.equal((await scan(installed,en)).total,'AUD 38.50');
    // A still-open review intentionally reopens on refresh. Start the offline check from the ledger.
    await installed.locator('#close-receipt').click();
    await warm.setOffline(true);
    await installed.reload();
    await installed.locator('#open-receipt').click();
    assert.equal((await scan(installed,zh)).total,'CNY 38.50');
    console.log('installed app, cached OCR, offline reload and second language verified');
  } finally { await browser.close(); }
}
run(process.argv[2]).catch(error=>{console.error(error);process.exitCode=1;});
