'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

async function main() {
  const [url, scan] = process.argv.slice(2);
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const context = await browser.newContext({viewport:{width:320,height:680},serviceWorkers:'block'});
    const p = await context.newPage();
    const posts=[];
    p.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
    const q = p.locator('#report-question'), file = p.locator('#report-file');
    const hint = p.locator('#question-draft-hint');
    const first = '2024 年合并营业收入是多少？', later = '2024 年的净利润是多少？';
    const name = 'private-document.txt', marker = 'private-source-body';
    const bytes = ['期间：年度','口径：合并','单位：百万美元','币种：USD','项目 | 2024 年度','Revenues | 139','Net income | 31',marker].join('\n');
    function attachment(contents=bytes, filename=name) {
      return {name:filename,mimeType:'text/plain',buffer:Buffer.from(contents)};
    }
    const stored = () => p.evaluate(()=>sessionStorage.getItem('finance.question.v1:'+location.pathname));
    async function contains(text) { await p.waitForFunction(expected=>document.getElementById('question-draft-hint').textContent.includes(expected),text); }
    await p.goto(url); await q.fill(first); await p.reload();
    assert.equal(await q.inputValue(),first);
    assert.ok(await p.locator('#report-source').isHidden());
    const popup = p.waitForEvent('popup');
    await p.evaluate(()=>window.open(location.href,'_blank'));
    const fresh = await popup;
    await fresh.locator('#report-question').waitFor();
    await fresh.reload();assert.equal(await fresh.locator('#report-question').inputValue(),'');await fresh.close();
    await p.locator('#question-draft-discard').click(); assert.equal(await stored(),null);
    await p.reload();assert.equal(await q.inputValue(),'');
    const closed = await p.context().newPage();await closed.goto(url);
    await closed.locator('#report-question').fill('这个问题只属于已关闭的标签');await closed.close();
    const reopened = await p.context().newPage();await reopened.goto(url);
    assert.equal(await reopened.locator('#report-question').inputValue(),'');await reopened.close();
    console.log('PASS same-tab refresh, opener-created tab isolation, explicit discard');

    await q.fill(first); await file.setInputFiles(attachment()); await contains('同一份财报');
    const record = JSON.parse(await stored());
    assert.deepEqual(Object.keys(record).sort(),['file','text']);
    assert.match(record.file,/^[\da-f]{64}$/);
    assert.doesNotMatch(JSON.stringify(record),/private-document|private-source-body/);
    await p.reload();assert.equal(await q.inputValue(),'');assert.ok(await p.locator('#report-source').isHidden());
    await contains('重新添加');
    await file.setInputFiles(attachment(bytes,'renamed.txt'));await contains('原件已匹配');
    assert.equal(await q.inputValue(),first);
    await p.reload();await file.setInputFiles(attachment(bytes+'!'));await contains('不匹配');
    assert.equal(await q.inputValue(),'');assert.equal(await stored(),null);
    await q.fill(later);await contains('同一份财报');
    await file.setInputFiles(attachment(bytes+'!','other-name.txt'));await contains('原件已匹配');
    assert.equal(await q.inputValue(),later);
    await file.setInputFiles(attachment());await contains('不匹配');assert.equal(await q.inputValue(),'');assert.equal(await stored(),null);
    await q.fill(first);await contains('同一份财报');await p.locator('#report-remove').click();assert.equal(await stored(),null);
    console.log('PASS reselect renamed same original, reject same-name different bytes, clear on replacement/removal, private bytes stay out of storage');

    await p.evaluate(()=>{
      const read=File.prototype.arrayBuffer;
      File.prototype.arrayBuffer=async function(){
        if (this.name==='held.txt') await new Promise(ok=>window.finishDraftHash=ok);
        return read.call(this);
      };
    });
    await file.setInputFiles(attachment(bytes,'held.txt'));await q.fill(later);
    await p.waitForFunction(()=>typeof window.finishDraftHash==='function');
    await q.fill('');await p.evaluate(()=>window.finishDraftHash());
    await p.waitForFunction(()=>!document.getElementById('question-draft-hint').textContent);
    assert.equal(await stored(),null);await p.reload();assert.equal(await q.inputValue(),'');
    console.log('PASS delayed original fingerprint cannot resurrect a cleared question');

    await file.setInputFiles(attachment());await q.fill(first);await contains('同一份财报');
    await p.locator('#report-ask').click();await p.locator('.answer-state').waitFor();
    assert.equal(await stored(),null);
    await p.reload();assert.equal(await q.inputValue(),'');
    await q.fill(first);await p.locator('.daily-question').first().waitFor();
    p.once('dialog',d=>d.accept());await p.locator('.daily-question').first().click();
    assert.equal(await stored(),null);await p.reload();assert.equal(await q.inputValue(),'');
    console.log('PASS completed question clears, replacing with a news prompt clears and does not restore a detached source');

    // Isolate draft retention from OCR quality. The full scan workflow has its own recognition regression.
    await p.evaluate(()=>{DocumentOCR.recognize=async()=>'private-screenshot-body';});
    const png={name:'private-image.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ylv8AAAAASUVORK5CYII=','base64')};
    await p.locator('#report-photo').setInputFiles(png);const ocr=p.locator('#report-ocr-text');
    await ocr.fill('private-manual-correction');
    assert.equal(await p.locator('#report-ocr-privacy').isVisible(),true);
    assert.equal(await stored(),null);await p.reload();
    assert.equal(await ocr.inputValue(),'');assert.ok(await p.locator('#report-ocr-review').isHidden());
    await p.evaluate(()=>{DocumentOCR.recognize=async()=>'private-screenshot-question';});
    await p.locator('#question-photo').setInputFiles(png);
    await p.locator('#report-ocr-use').click();assert.equal(await q.inputValue(),'private-screenshot-question');
    assert.equal(await stored(),null);await p.reload();assert.equal(await q.inputValue(),'');
    assert.equal(await p.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]).includes('private-')),false);
    console.log('PASS image, corrected OCR and image-based question not restored');

    if (scan) {
      await file.setInputFiles(scan);await q.fill(first);await p.locator('#report-ask').click();
      await p.locator('#scan-open').click();await p.locator('[data-scan=draft]').fill('private-scanned-page-note');
      assert.equal(await stored(),null);await p.reload();
      assert.equal(await p.locator('#source-viewer[open]').count(),0);
      assert.match(await p.locator('#notebook-count').innerText(),/^0/);
      console.log('PASS real image PDF, unsaved manual verification not written to the notebook or session');
    }
    await p.addInitScript(()=>{Storage.prototype.setItem=function(){throw new DOMException('storage denied','SecurityError');};});
    await p.reload();await q.fill(first);await contains('无法暂存');assert.equal(await q.inputValue(),first);
    assert.equal(await hint.isVisible(),true);
    assert.deepEqual(posts,[]);
    console.log('PASS unavailable session storage retains current-page editing and gives feedback');
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
