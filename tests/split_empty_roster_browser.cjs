'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');
async function main(){
  const [device,service]=process.argv.slice(2),browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  const before=process.env.SPLIT_ROSTER_BASELINE==='1',log={};
  try{
    for(const [mode,url] of [['device',device],['service',service]]){
      const ctx=await browser.newContext({serviceWorkers:'block'}),p=await ctx.newPage();await p.goto(url);await p.locator('#add-first-member').waitFor();
      await p.locator('#show-samples summary').click();
      const visible=await p.locator('body').innerText();assert.doesNotMatch(visible,/小林|小周|小陈/);
      await p.locator('#expense-text').fill('晚餐共120元，全组平摊');await p.locator('#parse').click();await p.locator('#draft').waitFor();
      const count=await p.locator('#payer option').count(),members=await p.locator('#participants input').count();
      assert.equal(count,1);assert.equal(members,0);assert.equal(await p.locator('#confirm').isDisabled(),true);
      log[mode]={emptyUI:true,visibleDemoPeople:false,payerOptions:count-1,participants:members};
      await ctx.close();
    }
    const ctx=await browser.newContext(),base=new URL('/api/studio/',service);
    const post=(route,data)=>ctx.request.post(new URL(route,base).href,{data});
    const sentence='晚餐共120元，全组平摊';
    const anonymous=await (await post('drafts/parse',{text:sentence})).json();
    const quote=await post('drafts/quote',{description:'晚餐',amount:'120',currency:'CNY',payer:11,people:[11,12,13]});
    const session=await (await post('session',{})).json();
    const after=await (await post('drafts/parse',{text:sentence})).json();
    log.api={anonymous:anonymous.data?.people,anonymousQuoteStatus:quote.status(),defaultMembers:session.members,defaultParsed:after.data?.people};
    if(before){assert.equal(Object.keys(session.members).length,3);assert.equal(anonymous.data.people.length,3);assert.equal(quote.status(),200);}
    else{assert.deepEqual(session.members,{});assert.deepEqual(anonymous.data.people,[]);assert.deepEqual(after.data.people,[]);assert.equal(quote.status(),422);}
    await ctx.close();console.log(JSON.stringify(log,null,2));if(process.env.SPLIT_ROSTER_LOG)await fs.writeFile(process.env.SPLIT_ROSTER_LOG,JSON.stringify(log,null,2));
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
