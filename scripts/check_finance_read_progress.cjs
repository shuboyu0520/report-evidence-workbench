'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
async function run(){
  const [url,report]=process.argv.slice(2);
  if(!url || !report) throw Error('Pass the finance URL and the Shopify 2024 10-K PDF.');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    const by=id=>page.locator('#'+id);
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.goto(url);
    await by('report-file').setInputFiles(report);
    await by('report-question').fill('2024 年净利润是多少？');
    await by('report-ask').click();
    await by('query-pages').waitFor();
    await by('query-stop').click();
    await by('report-ask-status').filter({hasText:'已停止'}).waitFor();
    assert.equal(await by('report-answer-card').isVisible(),false);
    assert.equal(await by('report-ask').isEnabled(),true);
    assert.equal(await by('report-question').inputValue(),'2024 年净利润是多少？');
    await by('report-question').fill('2022 年净利润是多少？');
    const start=Date.now();
    await by('report-ask').click();
    await by('report-answer').getByText(/-3,460/).waitFor({timeout:90000});
    const cold=Date.now()-start;
    await by('report-citations').getByText('原文第 77 页',{exact:true}).click();
    const viewer=page.locator('#source-viewer');
    await viewer.locator('canvas:visible').waitFor({timeout:30000});
    assert.match(await viewer.innerText(),/77 \/ 198/);
    await viewer.getByRole('button',{name:'关闭'}).click();
    await by('report-question').fill('2024 年净利润是多少？');
    const again=Date.now();
    await by('report-ask').click();
    await by('report-answer').getByText(/2,019/).waitFor();
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({result:'PASS cancel, retry, real original PDF page, reuse parsed file',coldMilliseconds:cold,repeatMilliseconds:Date.now()-again}));
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
