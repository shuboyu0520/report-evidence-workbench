'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');

async function run() {
  const url=process.argv[2];
  if(!url)throw Error('Pass the URL of splitagent.html.');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block',acceptDownloads:true});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const by=id=>page.locator('#'+id);
    await page.goto(url);
    await by('add-first-member').waitFor();
    assert.equal(await by('open-statement').isVisible(),false);
    const ids=await page.evaluate(async()=>{
      const roster=[];
      for(const name of ['晚舟','岸青','海棠','隐名同行','未参与者','独立垫付者'])roster.push(await SplitDevice.saveMember(null,{name}));
      const [a,b,c,d]=roster.map(m=>m.id);
      const fx=(rate,currency)=>({rate,currency,source:'manual',date:null});
      const ticket=(description,amount,people)=>({description,amount,people});
      await SplitDevice.saveEntry('meal',{description:'整张小票包含私密餐品',amount:'19.00',currency:'CNY',payer:c,people:[a,b,c,d],
        split_mode:'items',split_values:{},fx:fx('0.5','AUD'),
        items:[ticket('共同主食','10.00',[a,b,c]),ticket('专属松露','10.00',[d]),ticket('共享折扣','-1.00',[a,b,c])],
        receipt:{source:'PRIVATE SOURCE / 12345',amount:'19.00',currency:'CNY',image:document.createElement('canvas').toDataURL('image/jpeg')}});
      await SplitDevice.saveEntry('fx-round',{description:'零食',amount:'0.03',currency:'USD',payer:b,people:[a,b],split_mode:'equal',split_values:{},fx:fx('2.3','CNY')});
      await SplitDevice.saveEntry('exact',{description:'午餐',amount:'10.00',currency:'CNY',payer:b,people:[a,b],split_mode:'exact',split_values:{[a]:'7.25',[b]:'2.75'}});
      await SplitDevice.saveEntry('offset',{description:'另两人的住宿',amount:'50',currency:'CNY',payer:c,people:[b],split_mode:'equal',split_values:{}});
      await SplitDevice.saveEntry('ratio',{description:'船费',amount:'12',currency:'USD',payer:b,people:[a,b],split_mode:'ratio',split_values:{[a]:'1',[b]:'3'}});
      await SplitDevice.saveEntry('percent',{description:'出租车',amount:'40',currency:'USD',payer:b,people:[a,b],split_mode:'percentage',split_values:{[a]:'37.5',[b]:'62.5'}});
      await SplitDevice.saveEntry('only-payer',{description:'代垫班车',amount:'4',currency:'USD',payer:a,people:[b],split_mode:'equal',split_values:{}});
      await SplitDevice.saveEntry('no-transfer',{description:'自己垫付',amount:'8',currency:'CNY',payer:roster[5].id,people:[roster[5].id],split_mode:'equal',split_values:{}});
      await SplitDevice.saveMember(roster[0],{active:false});
      return roster.map(m=>m.id);
    });
    await page.reload();
    await by('open-statement').click();
    assert.equal(await by('statement-recipient').inputValue(),'group');
    const group=await by('statement-text').inputValue();
    await by('statement-details').check();
    assert.match(await by('statement-text').inputValue(),/另两人的住宿/);
    await by('statement-recipient').selectOption(String(ids[0]));
    const own=await by('statement-text').inputValue();
    assert.equal(await by('statement-detail-option').isVisible(),false);
    assert.match(own,/晚舟（已移出）的个人对账单/);
    assert.match(own,/共同主食　3 人均分，你分摊 CNY 3.34（含尾差 CNY 0.01）/);
    assert.match(own,/共享折扣　3 人均分，你分摊 CNY -0.34（含尾差 CNY -0.01）/);
    assert.match(own,/已选明细合计　你的份额 CNY 3.00/);
    assert.match(own,/整单换算后分摊　你的结算份额 AUD 1.50/);
    assert.match(own,/1 USD = 2.3 CNY/);
    assert.match(own,/整单 2 人均分　你的份额 USD 0.02（含尾差 USD 0.01）/);
    assert.match(own,/你的结算份额 CNY 0.04（含尾差 CNY 0.01）/);
    assert.match(own,/指定金额　你的份额 CNY 7.25/);
    assert.match(own,/你的份数 1 \/ 4　你的份额 USD 3.00/);
    assert.match(own,/约定 37.5%　你的份额 USD 15.00/);
    assert.match(own,/你只垫付，个人应摊 USD 0.00/);
    assert.match(own,/组内净额　应付 CNY 7.29\n建议付给 海棠　CNY 7.29/);
    assert.match(own,/午餐\n岸青垫付/);
    assert.match(own,/组内净额　应付 USD 14.00/);
    assert.doesNotMatch(own,/隐名同行|私密餐品|专属松露|另两人的住宿|PRIVATE SOURCE|base64|12345|未参与者|自己垫付|独立垫付者/);
    if(process.env.SPLIT_PERSONAL_SCREENSHOT)await page.screenshot({path:process.env.SPLIT_PERSONAL_SCREENSHOT});
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async v=>{window.copyOfStatement=v;}}}));
    await by('copy-statement').click();
    assert.equal(await page.evaluate(()=>window.copyOfStatement),own);
    const next=page.waitForEvent('download');
    await by('download-statement').click();const file=await next;
    assert.equal(file.suggestedFilename(),'SplitAgent-个人对账单.txt');
    assert.equal((await fs.readFile(await file.path(),'utf8')).replace(/^\uFEFF/,''),own);
    await by('statement-recipient').selectOption(String(ids[2]));
    assert.match(await by('statement-text').inputValue(),/建议由 晚舟（已移出） 付给你　CNY 7.29/);
    await by('statement-recipient').selectOption(String(ids[5]));
    assert.match(await by('statement-text').inputValue(),/组内净额　收付相抵，无需转账/);
    await by('statement-recipient').selectOption(String(ids[4]));
    assert.equal(await by('statement-text').inputValue(),'');
    assert.equal(await by('copy-statement').isDisabled(),true);
    assert.equal(await by('download-statement').isDisabled(),true);
    await by('close-statement').click();await by('open-statement').click();
    assert.equal(await by('statement-text').inputValue(),group);
    assert.equal(await by('statement-details').isChecked(),false);
    assert.deepEqual(errors,[]);
    console.log('PASS all split modes, per-item positive and discount remainder, exchange rounding, personal vs net settlement, archived member, payer-only items, empty recipient, private text copy/download and default group view');
  } finally {await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
