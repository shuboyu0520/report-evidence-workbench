'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

function twoPagePDF() {
  const lines = ['Cover page.', 'Foreign exchange risk and hedging costs are discussed here.'];
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
  ];
  for (const [index, line] of lines.entries()) {
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 220] /Resources << /Font << /F 7 0 R >> >> /Contents '+(4+index*2)+' 0 R >>');
    const stream = 'BT /F 9 Tf 12 180 Td ('+line+') Tj ET';
    objects.push('<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream');
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += (index+1)+' 0 obj\n'+object+'\nendobj\n';
  });
  const xref = pdf.length;
  pdf += 'xref\n0 '+offsets.length+'\n0000000000 65535 f \n';
  for (const offset of offsets.slice(1)) pdf += String(offset).padStart(10,'0')+' 00000 n \n';
  return Buffer.from(pdf+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n','ascii');
}

async function run() {
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROME_BIN});
  const errors = [], uploads = [];
  try {
    for (const width of [390, 1280]) {
      const page = await browser.newPage({viewport:{width,height:820}});
      page.on('pageerror', err => errors.push(err.message));
      page.on('request', req => { if(req.method()==='POST') uploads.push(req.url()); });
      await page.goto(process.argv[2]);
      for (const pdf of [false, true]) {
        await page.locator('#report-file').setInputFiles({
          name:pdf?'annual.pdf':'annual.txt', mimeType:pdf?'application/pdf':'text/plain',
          buffer:pdf ? twoPagePDF() : Buffer.from('Cover page.\fForeign exchange risk\nOnly the original source has this second line.'),
        });
        await page.locator('#report-question').fill('Foreign exchange risk');
        await page.locator('#report-ask').click();
        const link=page.locator('#report-citations').getByText('原文第 2 页',{exact:true});
        await link.click();
        const dialog=page.getByRole('dialog');
        await dialog.getByText('第 2 / 2 页',{exact:true}).waitFor();
        await dialog.getByText('查看本题引用',{exact:true}).click();
        assert.match(await dialog.locator('blockquote').first().innerText(),/Foreign exchange risk/);
        if (pdf) {
          const canvas=dialog.locator('canvas:visible');
          await canvas.waitFor();
          assert.match(await dialog.getByText('单独打开 PDF').getAttribute('href'),/^blob:.*#page=2$/);
          await dialog.getByRole('button',{name:'放大原页'}).click();
          await page.waitForFunction(()=>{const c=document.querySelector('#source-viewer canvas:not([hidden])');return c && c.clientWidth>c.parentElement.clientWidth});
          await dialog.getByRole('button',{name:'适应宽度'}).click();
        } else {
          assert.match(await dialog.locator('pre').innerText(),/Only the original source/);
        }
        await dialog.getByRole('button',{name:'上一页'}).click();
        await dialog.getByText('第 1 / 2 页',{exact:true}).waitFor();
        assert.equal(await dialog.getByRole('button',{name:'上一页'}).isDisabled(),true);
        if (!pdf) assert.match(await dialog.locator('pre').innerText(),/Cover page/);
        await dialog.getByText('跳页与全文查找').click();
        const query=dialog.getByRole('searchbox');
        await query.fill('Foreign exchange risk');
        await query.press('Enter');
        await dialog.getByText('共找到 1 个匹配页。').waitFor();
        await dialog.getByText('第 2 / 2 页',{exact:true}).waitFor();
        await query.fill('.*+?');
        await query.press('Enter');
        await dialog.getByText(/未找到这个词/).waitFor();
        const number=dialog.getByLabel('页码',{exact:true});
        await number.fill('3'); await number.press('Enter');
        await dialog.getByText(/请输入 1 到 2/).waitFor();
        await number.fill('１'); await number.press('Enter');
        await dialog.getByText('第 1 / 2 页',{exact:true}).waitFor();
        await dialog.getByRole('button',{name:'返回引用页 2'}).click();
        await dialog.getByText('第 2 / 2 页',{exact:true}).waitFor();
        await page.keyboard.press('Escape');
        await dialog.waitFor({state:'detached'});
        assert.equal(await link.evaluate(el=>el===document.activeElement),true);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      }
      await page.close();
    }
    if (process.argv[3]) await realAnnual(browser, errors, uploads);
    assert.deepEqual(errors,[]); assert.deepEqual(uploads,[]);
    console.log('PASS local TXT/PDF original pages, citation, navigation, zoom, keyboard focus and no upload at 390/1280px');
  } finally { await browser.close(); }
}

async function realAnnual(browser,errors,uploads) {
  const page = await browser.newPage({viewport:{width:390,height:820}});
  page.on('pageerror',err=>errors.push(err.message));
  page.on('request',req=>{if(req.method()==='POST') uploads.push(req.url());});
  await page.goto(process.argv[2]);
  await page.evaluate(async bytes => {
    const pdfjs = await import(new URL('studio/vendor/pdf.min.mjs',document.baseURI));
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('studio/vendor/pdf.worker.min.mjs',document.baseURI).href;
    const task=pdfjs.getDocument({data:new Uint8Array(bytes)});
    const doc=await task.promise, first=await doc.getPage(1);
    const proto=Object.getPrototypeOf(first), get=proto.getTextContent;
    window.readCount=0;
    proto.getTextContent=function(...args) {window.readCount++;return get.apply(this,args);};
    await task.destroy();
  },Array.from(twoPagePDF()));
  await page.locator('#report-file').setInputFiles(process.argv[3]);
  await page.locator('#report-question').fill('2024 年合并净利润是多少？');
  await page.locator('#report-ask').click();
  const citation=page.locator('#report-citations').getByText('原文第 77 页',{exact:true});
  await citation.waitFor({timeout:90000});
  const reads=await page.evaluate(()=>window.readCount);
  assert.equal(reads,198);
  await citation.click();
  const dialog=page.getByRole('dialog');
  const position=n=>dialog.getByText('第 '+n+' / 198 页',{exact:true});
  await position(77).waitFor();
  await dialog.getByText('跳页与全文查找').click();
  const number=dialog.getByLabel('页码',{exact:true});
  await number.fill('198'); await number.press('Enter');
  await position(198).waitFor();
  assert.ok(await dialog.getByRole('button',{name:'下一页'}).isDisabled());
  await number.fill('199'); await number.press('Enter');
  await dialog.getByText(/请输入 1 到 198/).waitFor();
  const query=dialog.getByRole('searchbox');
  await query.fill('research and development'); await query.press('Enter');
  const matches=dialog.getByLabel('选择关键词匹配页');
  await matches.waitFor();
  const pages=await matches.locator('option').evaluateAll(options=>options.map(el=>el.value).filter(Boolean));
  assert.ok(pages.length>1);
  const last=Number(pages.at(-1));
  await matches.selectOption(String(last)); await position(last).waitFor();
  await dialog.locator('canvas:visible').waitFor();
  const size=()=>dialog.evaluate(el=>({width:el.clientWidth,overflow:el.scrollWidth>el.clientWidth,
    reading:el.querySelector('.source-body').clientHeight}));
  const mobile=await size(); assert.ok(!mobile.overflow && mobile.reading>180, JSON.stringify(mobile));
  if (process.argv[4]) await page.screenshot({path:path.join(process.argv[4],'原文查找_手机.png')});
  await page.setViewportSize({width:1280,height:850});
  await page.waitForFunction(()=>{
    const canvas=document.querySelector('#source-viewer canvas:not([hidden])');
    return canvas && canvas.width>=canvas.clientWidth*.95;
  });
  const desktop=await size(); assert.ok(!desktop.overflow && desktop.reading>300,JSON.stringify(desktop));
  if (process.argv[4]) await page.screenshot({path:path.join(process.argv[4],'原文查找_桌面.png')});
  await dialog.getByRole('button',{name:'返回引用页 77'}).click(); await position(77).waitFor();
  await query.fill('no-such-full-phrase-xxx'); await query.press('Enter');
  await dialog.getByText(/未找到这个词/).waitFor();
  await position(77).waitFor();
  assert.equal(await page.evaluate(()=>window.readCount),reads);
  await dialog.getByRole('button',{name:'关闭'}).click();
  assert.equal(await page.locator('.answer-state').innerText(),'已定位原表数值');
  // A service-backed answer can have a citation without a local text index.
  // Search builds that index on first use and reuses it across dialog sessions.
  await page.evaluate(async bytes=>{
    const file=new File([new Uint8Array(bytes)],'small.pdf',{type:'application/pdf'});
    const active={file,name:file.name,url:URL.createObjectURL(file)};
    const {openSourcePage}=await import(new URL('studio/source-page-viewer.mjs',document.baseURI));
    window.openUnindexedSource=()=>openSourcePage(active,2,[]);
  },Array.from(twoPagePDF()));
  for (let i=0; i<2; i++) {
    await page.evaluate(()=>window.openUnindexedSource());
    await dialog.getByText('第 2 / 2 页',{exact:true}).waitFor();
    await dialog.getByText('跳页与全文查找').click();
    await query.fill('cover'); await query.press('Enter');
    await dialog.getByText('第 1 / 2 页',{exact:true}).waitFor();
    await dialog.getByRole('button',{name:'关闭'}).click();
    assert.equal(await page.evaluate(()=>window.readCount),reads+2);
  }
  console.log('PASS Shopify FY2024: 198 pages, '+pages.length+' matching pages, jump 198, last hit '+last+
    ', return 77, no repeat text extraction; readable original area '+mobile.reading+'px mobile / '+desktop.reading+'px desktop');
  await page.close();
}
run().catch(e=>{console.error(e);process.exitCode=1;});
