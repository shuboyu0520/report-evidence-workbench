'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');

async function run(){
  const [url,annual,quarter]=process.argv.slice(2);
  if(!url||!annual||!quarter) throw Error('Supply the self-hosted reader URL and Shopify FY2024 and OpenText Q4 FY2025 PDFs.');
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
  try {
    const page=await browser.newPage();
    const errors=[],requests=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.on('request',req=>{if(req.method()==='POST') requests.push(new URL(req.url()).pathname);});
    await page.route('**/api/finance/daily',route=>route.fulfill({status:503,body:''}));
    await page.addInitScript(()=>{
      const native=AbortSignal.timeout.bind(AbortSignal);
      AbortSignal.timeout=ms=>native(window.testShortDeadline && ms===45000?70:ms);
    });
    await page.goto(url);
    assert.equal(await page.locator('meta[name=studio-runtime]').getAttribute('content'),'service');
    const absentModelEndpoint=process.argv.includes('--offline-model-endpoint');
    assert.equal((await (await page.request.get(new URL('/health',url).href)).json()).model_configured,absentModelEndpoint);
    const ask=async (q,state,text,pageNo)=>{
      await page.locator('#report-question').fill(q);await page.locator('#report-ask').click();
      await page.locator('.answer-state').waitFor({timeout:90000});
      assert.equal(await page.locator('.answer-state').innerText(),state,q);
      assert.ok((await page.locator('.answer-text').innerText()).includes(text),q);
      if(pageNo) await page.locator('#report-citations').getByText('原文第 '+pageNo+' 页',{exact:true}).waitFor();
    };
    const raw='已定位原表数值',passage='相关原文';
    await page.locator('#report-file').setInputFiles(annual);
    await ask('2024 年净利润是多少？',raw,'2,019 百万美元',77);
    await ask('2024 年经营现金流是多少？',raw,'1,616 百万美元',79);
    await ask('2024 年经营现金流同比增长多少？','按原表两期数值计算','71.19%',79);
    await ask('2024 年按经营现金流减购买固定资产现金支出计算自由现金流是多少？','按所选现金流口径计算','1,597 百万美元',79);
    await page.locator('#report-citations').getByText('原文第 79 页',{exact:true}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByText('第 79 / 198 页',{exact:true}).waitFor();await dialog.locator('canvas:visible').waitFor();
    await dialog.getByRole('button',{name:'关闭'}).click();
    await page.locator('#notebook-save').click();await page.locator('#notebook-open').waitFor();
    await page.getByText('编辑资料信息',{exact:true}).click();
    await page.locator('#report-published').fill('2020-12-30');
    await ask('2024 年净利润是多少？','现有资料证据不足','早于原表',77);
    await page.locator('#report-published').fill('');
    await page.locator('#report-file').setInputFiles(quarter);
    await ask('2025 财年第四季度净利润是多少？',raw,'28,884 千美元',8);
    await ask('2025 年第四季度净利润同比变化多少？','按原表两期数值计算','-88.37%',8);
    await page.locator('#finance-notebook > summary').click();
    await page.locator('#notebook-format').selectOption('csv');const dl=page.waitForEvent('download');
    await page.locator('#notebook-export').click();
    assert.ok((await fs.readFile(await (await dl).path(),'utf8')).includes('"1616","-19","1597"'));
    assert.deepEqual(requests,[]);
    console.log('PASS self-hosted annual, fiscal quarter, YoY, cash flow, original PDF and worksheet; zero POSTs');
    const file=name=>({name,mimeType:'text/plain',buffer:Buffer.from('Foreign exchange exposure arises from overseas subscriptions.\nExchange rates are monitored monthly.')});
    await page.locator('#report-file').setInputFiles(file('unmodelled.txt'));
    const firstService=page.waitForResponse(res=>new URL(res.url()).pathname.endsWith('/questions'));
    await ask('Foreign exchange exposure',passage,'相关原文',1);
    const reply=await firstService, response=await reply.json();
    console.log('Actual FastAPI query',absentModelEndpoint?'configured unavailable model':'unconfigured model',
      reply.status(),response.verification || response.detail);
    assert.match(await page.locator('#report-ask-status').innerText(),absentModelEndpoint ? /服务未完成|服务查证超时|服务也未定位/ : /服务也未定位/);
    assert.equal(requests.filter(p=>p==='/reports').length,1);
    await page.route('**/questions',route=>route.abort('connectionrefused'));
    await ask('exchange rates',passage,'相关原文',1);
    assert.match(await page.locator('#report-ask-status').innerText(),/服务未完成/);
    assert.equal(requests.filter(p=>p==='/reports').length,1);
    await page.unroute('**/questions');
    await page.route('**/questions',async route=>{
      await new Promise(resolve=>setTimeout(resolve,260));
      await route.fulfill({status:503,body:''}).catch(()=>{});
    });
    await page.evaluate(()=>{window.testShortDeadline=true;});
    await ask('exchange exposure',passage,'相关原文',1);
    assert.match(await page.locator('#report-ask-status').innerText(),/服务查证超时/);
    await page.evaluate(()=>{window.testShortDeadline=false;});await page.unroute('**/questions');
    console.log('PASS actual reader response and injected unavailable/deadline failures retain local page; upload reused');
    let release,received;const gate=new Promise(r=>{release=r;});const arrival=new Promise(r=>{received=r;});
    await page.route('**/reports',async route=>{
      const response=await route.fetch();received();await gate;await route.fulfill({response});
    });
    await page.locator('#report-file').setInputFiles(file('cancel-and-retry.txt'));
    const beforeQuestions=requests.filter(p=>p.endsWith('/questions')).length;
    await page.locator('#report-question').fill('Foreign exchange exposure');await page.locator('#report-ask').click();
    await arrival;await page.locator('#query-stop').click();await page.locator('#report-ask-status').getByText(/已停止/).waitFor();
    assert.equal(requests.filter(p=>p.endsWith('/questions')).length,beforeQuestions);
    await page.locator('#report-ask').click();await page.locator('#report-ask-status').getByText(/正在转交/).waitFor();
    release();await page.locator('.answer-state').waitFor();
    assert.equal(requests.filter(p=>p==='/reports').length,2);
    assert.equal(requests.filter(p=>p.endsWith('/questions')).length,beforeQuestions+1);
    assert.deepEqual(errors,[]);
    console.log('PASS cancellation while upload receipt is pending: one upload, zero questions for canceled run, one question on retry');
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
