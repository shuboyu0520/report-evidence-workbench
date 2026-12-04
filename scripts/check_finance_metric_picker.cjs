'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');
async function main() {
  const [url,annual,quarter,unknown]=process.argv.slice(2);
  if (!unknown) throw Error('Supply the entry URL and original Shopify FY2024, OpenText Q4 2025, and Jackson FY2024 PDFs.');
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    await page.goto(url);
    const picker=page.locator('#metric-discover'), period=page.locator('#metric-period'), metric=page.locator('#metric-name');
    const file=page.locator('#report-file'), ask=page.locator('#report-question'), action=page.locator('#metric-use');
    const state=page.locator('.answer-state'), answer=page.locator('.answer-text');
    const options=element=>element.locator('option').allTextContents();
    const headings=()=>page.locator('#report-citations .citation-heading').allInnerTexts();
    async function ready(){await picker.focus();await picker.press('Enter');await period.waitFor({timeout:90000});}
    async function result(word,physical){
      await state.waitFor({timeout:90000});assert.equal(await state.innerText(),'已定位原表数值');assert.ok((await answer.innerText()).includes(word));
      assert.ok((await headings()).some(s=>s.includes('原文第 '+physical+' 页')));
    }
    assert.equal(await picker.isVisible(),false);
    await ask.fill('我写了一半的问题');
    await file.setInputFiles(annual);await ready();
    assert.equal(await ask.inputValue(),'我写了一半的问题');assert.deepEqual(await options(period),['2024 年度','2023 年度','2022 年度']);
    assert.equal(await period.evaluate(el=>el===document.activeElement),true);
    await metric.selectOption({label:'净利润'});assert.match(await action.innerText(),/替换当前问题/);await action.focus();await action.press('Enter');
    await result('2,019 百万美元',77);
    const exported=page.waitForEvent('download');await page.locator('#report-download').click();
    const note=await fs.readFile(await (await exported).path(),'utf8');assert.match(note,/2024 年度合并净利润/);assert.match(note,/原文第 77 页/);
    await page.locator('.question-tools summary').click();await page.locator('#report-clarify').click();await page.locator('#report-apply').click();
    assert.doesNotMatch(await ask.inputValue(),/Shopify-FY2024/);await page.locator('#report-ask').click();await result('2,019 百万美元',77);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    console.log('PASS mobile keyboard, original-year list, existing question, exact answer, clarify and TXT export');
    await file.setInputFiles(quarter);assert.equal(await period.isVisible(),false);await ready();
    assert.ok((await options(period)).includes('截至 2025-06-30 的三个月'));
    await period.selectOption({label:'截至 2025-06-30 的三个月'});await metric.selectOption({label:'净利润'});await action.click();await state.waitFor();
    assert.equal(await state.innerText(),'已定位原表数值');assert.match(await answer.innerText(),/截至 2025-06-30 的三个月/);
    console.log('PASS non-calendar fiscal report offers source-dated three months and yields a cited cell',await headings());
    await file.setInputFiles(unknown);await picker.click();await page.getByText('未找到期间、单位和币种都能核对的指标。可直接提问或查看原文。',{exact:true}).waitFor({timeout:90000});
    assert.equal(await period.isVisible(),false);await page.locator('#metric-original').click();await page.locator('#source-viewer[open]').waitFor();await page.keyboard.press('Escape');
    console.log('PASS unknown currency suppresses choices and opens source');
    const uploadTXT=(name,t)=>file.setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(t)});
    await uploadTXT('数据2027.txt','口径：合并\n期间：年度\n币种：USD\n单位：百万美元\n项目 | 2023 年度 | 2021 年度\n营业收入 | 23 | 21\n净利润 | 8 | (4)');
    await ready();assert.deepEqual(await options(period),['2023 年度','2021 年度']);await period.selectOption({label:'2021 年度'});await metric.selectOption({label:'净利润'});await action.click();await result('-4 百万美元',1);
    await uploadTXT('口径未明.txt','单位：百万美元\n币种：USD\n项目 | 2024 | 2023\n净利润 | 5 | 6');await picker.click();
    await page.locator('#metric-original').waitFor();assert.equal(await period.isVisible(),false);
    console.log('PASS tagged TXT only uses stated years, signed cells and a defined annual period');
    await file.setInputFiles(annual);
    // Hold the browser's file read so stopping, file replacement and old completion can interleave deterministically.
    await page.evaluate(()=>{const read=File.prototype.arrayBuffer;
      File.prototype.arrayBuffer=async function(){if(this.name.includes('Shopify')) await new Promise(ok=>window.releaseRead=ok);return read.call(this);};});
    await picker.click();await page.locator('#query-stop').click();await page.evaluate(()=>window.releaseRead());
    await picker.waitFor();await page.waitForFunction(()=>!document.getElementById('metric-discover').disabled);
    assert.equal(await period.isVisible(),false);assert.match(await page.locator('#report-ask-status').innerText(),/停止/);
    await uploadTXT('新.txt','期间：年度\n单位：元\n币种：CNY\n项目 | 2020 | 2019\n营业收入 | 12 | 7');await ready();
    assert.deepEqual(await options(period),['2020 年度','2019 年度']);assert.deepEqual(await options(metric),['营业收入']);
    await page.locator('#report-remove').click();assert.equal(await picker.isVisible(),false);
    console.log('PASS cancelled reading, file replacement and removal clear old candidates');
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
