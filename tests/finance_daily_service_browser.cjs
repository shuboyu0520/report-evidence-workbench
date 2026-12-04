'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');

async function main(){
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Australia/Sydney'}).format(new Date());
  const previous=new Date(Date.parse(today)-86400000).toISOString().slice(0,10);
  const edition=(day,title)=>({date:day,status:'fresh',engine:'editorial',items:[{
    title,source:'香港金融管理局',published_at:day+'T00:00:00+11:00',
    url:'https://www.hkma.gov.hk/gb_chi/news-and-media/press-releases/test/',question:'投资附注是否单列政府债券持仓？',
  }]});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    const external=[];page.on('request',r=>{if(r.url().includes('raw.githubusercontent.com'))external.push(r.url());});
    let local=edition(previous,'上期官方公告'), api=edition(today,'今日官方公告');
    let resolveGate;
    const gate=new Promise(r=>{resolveGate=r;});
    await page.route('**/studio/finance-daily.json',r=>r.fulfill({json:local}));
    await page.route('**/api/finance/daily',async r=>{
      await gate;
      if (!api) return r.fulfill({status:503,body:''});
      return r.fulfill({json:api});
    });
    await page.goto(process.argv[2]);
    assert.equal(await page.locator('meta[name=studio-runtime]').getAttribute('content'),'service');
    await page.getByRole('link',{name:'上期官方公告'}).waitFor();
    assert.match(await page.locator('#daily-status').innerText(),/最近可用/);
    await page.locator('.daily-question').focus();
    resolveGate();
    await page.getByRole('link',{name:'今日官方公告'}).waitFor();
    assert.equal(await page.locator('.daily-question').evaluate(n=>document.activeElement===n),true);
    assert.equal(await page.locator('#daily-status').innerText(),'');
    api=null;
    await page.reload();
    await page.getByRole('link',{name:'今日官方公告'}).waitFor();
    await page.evaluate(()=>localStorage.setItem('finance-public-edition-v1','broken'));
    api=edition(previous,'较旧的服务响应');
    local=edition(today,'当前附带的公开版');
    await page.reload();
    await page.getByRole('link',{name:'当前附带的公开版'}).waitFor();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('finance-public-edition-v1')||'null')?.items[0].title==='当前附带的公开版');
    assert.equal(await page.getByRole('link',{name:'较旧的服务响应'}).count(),0);
    await page.evaluate(()=>localStorage.clear());
    api=edition('2099-01-01','时钟错误的未来公告');
    local={...edition(today,'来源错误'),items:[{...edition(today,'来源错误').items[0],url:'https://example.com/news'}]};
    await page.reload();
    await page.getByText('每日选题暂时不可用，可以先查看官方新闻稿。').waitFor();
    assert.equal(await page.locator('#daily-controls').isVisible(),false);
    assert.deepEqual(external,[]);
    console.log('PASS slow live issue, immediate dated edition, preserved focus, latest cached reopening, corrupt cache repair, older/future/invalid source rejected.');
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
