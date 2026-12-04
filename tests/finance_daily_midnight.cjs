'use strict';
// node tests/finance_daily_midnight.cjs <standalone finance folder> <output.json>
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {origin}=require('../scripts/measure_product_startup.cjs');
const key='finance-public-edition-v1', live='https://raw.githubusercontent.com/shuboyu0520/report-evidence-workbench/finance-daily/edition.json';
const start='2026-12-04T12:59:30Z', yesterday='2026-12-04', today='2026-12-05';
const secret='PRIVATE-QA-DATA', localFile='private-rollover-check.txt';
function issue(date,rows) {
  const questions={a:'2024 年合并营业收入是多少？',b:'2024 年合并净利润是多少？',c:'去年哪些成本增加？',d:'最新期间收入如何拆分？'};
  return {date,status:'fresh',engine:'rules',items:rows.map(id=>({
    title:'演练 '+date+' · '+id,source:'香港金融管理局',
    url:'https://www.hkma.gov.hk/gb_chi/news-and-media/press-releases/?rollover-test='+id,
    question:questions[id],published_at:'2026-12-03T08:00:00+08:00',
  }))};
}
const first=issue(yesterday,['a','b','c']), next=issue(today,['b','a','d']), single=issue(today,['d']);
async function active(p){return p.evaluate(()=>{const el=document.activeElement;return {tag:el.tagName,id:el.id,
  url:el.closest('#daily-list li')?.querySelector('h2 a')?.getAttribute('href')||'',text:el.tagName==='BODY'?'':el.textContent.trim().slice(0,90)};});}
async function main(){
  const [source,report]=process.argv.slice(2);
  if(!source||!report)throw Error('Finance folder and JSON output required');
  const temp=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(temp,'finance-rollover-'));
  let browser,site;
  const results={clock:{utcStart:start,appZone:'Australia/Sydney',browserZone:'America/Los_Angeles'},fixtures:{first,next,single},cases:{}};
  try{
    await fs.cp(path.resolve(source),dir,{recursive:true});
    await fs.writeFile(path.join(dir,'studio','finance-daily.json'),JSON.stringify(first));
    site=await origin(dir,false);
    browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
    for(const scenario of ['editing-offline','existing-answer','expanded-row','folded-row','toggle-removed','retry-focus','keyboard-retry','reconnect-in-flight']){
      const result={};results.cases[scenario]=result;
      const context=await browser.newContext({viewport:{width:360,height:740},timezoneId:results.clock.browserZone});
      let online=true,hold=false,sawPaused,unblock;
      const held=new Promise(r=>sawPaused=r),release=new Promise(r=>unblock=r);
      const payload=scenario==='toggle-removed'?single:next;
      let attempted=0;
      let feedAvailable=scenario!=='keyboard-retry';
      const traffic=[];
      context.on('request',r=>traffic.push({method:r.method(),url:r.url(),body:r.postData()||''}));
      await context.route(live,async route=>{
        attempted++;
        if(hold){sawPaused();await release;await route.abort('failed');return;}
        if(!online){await route.abort('internetdisconnected');return;}
        if(!feedAvailable){await route.fulfill({status:503,body:'test feed unavailable'});return;}
        await route.fulfill({json:payload});
      });
      const p=await context.newPage();p.setDefaultTimeout(4500);
      const expanded=()=>p.locator('#daily-more').getAttribute('aria-expanded');
      try{
        await p.clock.install({time:new Date(start)});await p.goto(site.address);
        await p.locator('#daily-edition').filter({hasText:yesterday}).waitFor();
        await p.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
        assert.equal(await p.locator('#daily-status').innerText(),'');
        if(['editing-offline','existing-answer','expanded-row','toggle-removed'].includes(scenario)){
          await p.locator('#daily-more').click();assert.equal(await expanded(),'true');
        }
        if(scenario==='editing-offline'||scenario==='existing-answer'){
          await p.locator('.daily-question').nth(1).click();
          await p.locator('#report-file').setInputFiles({name:localFile,mimeType:'text/plain',buffer:Buffer.from('口径：合并\n期间：年度\n单位：百万元人民币\n币种：CNY\n项目 | 2024 年度\n净利润 | 42\n'+secret)});
          await p.locator('#report-ask').click();
          await p.locator('.answer-text').filter({hasText:'42 百万元人民币'}).waitFor();
          await p.locator('#notebook-save').click();await p.locator('#notebook-count').filter({hasText:'1 条'}).waitFor();
          if(scenario==='editing-offline'){await p.locator('#report-question').fill(first.items[1].question+' 请标出原表口径。');await p.locator('#report-question').evaluate(el=>el.setSelectionRange(5,8));}
          else await p.locator('#research-article').focus();
          result.leadBefore=await p.locator('#research-article').innerText();
        }
        if(scenario==='expanded-row')await p.locator('.daily-question').nth(1).focus();
        if(scenario==='folded-row')await p.locator('.daily-question').first().focus();
        if(scenario==='toggle-removed')await p.locator('#daily-more').focus();
        const offline=['editing-offline','retry-focus','reconnect-in-flight'].includes(scenario);
        if(offline){
          online=false;if(scenario==='reconnect-in-flight')hold=true;
          site.online(false);await context.setOffline(true);
        }
        await p.clock.fastForward(60500);
        if(offline && scenario!=='reconnect-in-flight'){
          await p.locator('#daily-status').filter({hasText:/最近可用|上次载入/}).waitFor();
          assert.match(await p.locator('#daily-edition').innerText(),/12-04/);
          result.offline=await p.locator('#daily-status').innerText();
          if(scenario==='retry-focus')await p.locator('#daily-retry').focus();
        }
        if(scenario==='reconnect-in-flight')await Promise.race([held,new Promise((_,reject)=>setTimeout(()=>reject(Error('held live request never started')),4500))]);
        if(offline){
          online=true;site.online(true);await context.setOffline(false);
          if(scenario==='reconnect-in-flight'){hold=false;unblock();}
        }
        if(scenario==='keyboard-retry'){
          await p.locator('#daily-status').filter({hasText:/最近可用|上次载入/}).waitFor();
          feedAvailable=true;await p.locator('#daily-retry').focus();await p.keyboard.press('Enter');
        }
        await p.locator('#daily-edition').filter({hasText:today}).waitFor();
        result.focus=await active(p);result.expanded=await expanded();result.liveRequests=attempted;
        assert.equal(await p.locator('#daily-status').innerText(),'');
        assert.equal(await p.evaluate(k=>JSON.parse(localStorage.getItem(k)).date,key),today);
        if(scenario==='editing-offline'||scenario==='existing-answer'){
          assert.equal(await p.locator('#research-article').innerText(),result.leadBefore);
          assert.equal(await p.locator('#research-article').getAttribute('href'),first.items[1].url);
          assert.equal(await p.locator('#report-source-name').innerText(),localFile);
          assert.equal(await p.locator('#notebook-count').innerText(),'1 条摘录');
          assert.equal(result.expanded,'true');
          if(scenario==='editing-offline'){
            assert.equal(result.focus.id,'report-question');
            assert.equal(await p.locator('#report-question').inputValue(),first.items[1].question+' 请标出原表口径。');
            assert.deepEqual(await p.locator('#report-question').evaluate(el=>[el.selectionStart,el.selectionEnd]),[5,8]);
          }else {assert.match(await p.locator('.answer-text').innerText(),/42 百万元人民币/);assert.equal(result.focus.id,'research-article');}
        }
        if(scenario==='expanded-row'||scenario==='folded-row'){
          assert.equal(result.focus.tag,'BUTTON');
          assert.equal(result.focus.url,next.items[0].url);
          assert.equal(result.expanded,scenario==='expanded-row'?'true':'false');
        }
        if(scenario==='toggle-removed'||scenario==='retry-focus'||scenario==='keyboard-retry'){
          assert.equal(result.focus.tag,'A');assert.equal(result.focus.url,payload.items[0].url);
        }
        if(scenario==='toggle-removed')assert.equal(await p.locator('#daily-more').isVisible(),false);
        result.ok=true;
      }catch(e){result.ok=false;result.error=e.message.split('\n')[0];result.focus=await active(p);result.liveRequests=attempted;result.edition=await p.locator('#daily-edition').innerText();}
      finally{
        hold=false;unblock();site.online(true);
        result.nonGET=traffic.filter(r=>r.method!=='GET').length;
        result.privateOutgoing=traffic.some(r=>[secret,localFile].some(v=>r.url.includes(v)||r.body.includes(v)));
        result.outside=[...new Set(traffic.map(r=>r.url).filter(u=>!u.startsWith(site.address)))];
        if(result.nonGET||result.privateOutgoing||result.outside.some(u=>u!==live))result.ok=false;
        await context.close();
      }
      console.log(scenario,result.ok?'PASS':'FAIL',result.focus?.tag,result.error||'');
    }
    await fs.writeFile(report,JSON.stringify(results,null,2)+'\n');
    assert.ok(Object.values(results.cases).every(r=>r.ok),'One or more midnight checks failed');
  }finally{
    if(browser)await browser.close();if(site)await site.close();
    const verified=await fs.realpath(dir);
    if(path.dirname(verified)===temp && path.basename(verified).startsWith('finance-rollover-'))await fs.rm(verified,{recursive:true,force:true});
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
