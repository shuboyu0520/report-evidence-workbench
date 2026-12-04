'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const tools=require('../docs/studio/split-tools.js');
const input=JSON.parse(fs.readFileSync(0,'utf8'));

// Adapter only. No expected amount is calculated using product code.
function state(tools,roster,records,repayments) {
  return Object.fromEntries(['CNY','AUD','USD'].map(unit=>{
    const {balances,transfers,total}=tools.summarize(records,roster,unit,repayments);
    return [unit,{balances,transfers,total}];
  }));
}
async function browserProbe() {
  const {chromium}=require('playwright');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  try {
    for(const fixture of input.fixtures) {
      const ctx=await browser.newContext({serviceWorkers:'block',acceptDownloads:true});
      const p=await ctx.newPage();await p.goto(process.argv[2]);
      await p.locator('#add-first-member').waitFor();
      await p.locator('#open-backup').click();
      await p.locator('#backup-file').setInputFiles({name:'audit.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture.backup))});
      await p.locator('#restore-backup').click();
      await p.locator('#backup-message').getByText(/账本已恢复/).waitFor();
      await p.locator('#close-backup').click();
      await p.reload();await p.waitForFunction(()=>document.querySelector('#parse')?.disabled===false);
      const actual=await p.evaluate(async()=>{
        const b=await SplitDevice.snapshot();
        return Object.fromEntries(['CNY','AUD','USD'].map(c=>{
          const {balances,total}=SplitTools.summarize(b.entries,b.members,c,b.repayments);
          return [c,{balances,total}];
        }));
      });
      assert.deepEqual(actual,fixture.expected,fixture.label);
      for(const [currency,expected] of Object.entries(fixture.expected)) {
        await p.locator('#currency-view').selectOption(currency);
        const shown=await p.locator('#total').innerText();
        assert.equal(shown.replace(/\s/g,''),currency+fixture.totalText[currency]);
        const rendered=await p.locator('#balances .balance-row').allTextContents();
        for(const member of fixture.backup.members) {
          const index=String(member.id),value=expected.balances[index];
          if(!member.active && !value)continue;
          const row=rendered.find(s=>s.includes(member.name));
          assert.ok(row?.includes(fixture.balanceText[currency][index]),member.name+' '+row);
        }
      }
      await p.locator('#open-backup').click();
      const pending=p.waitForEvent('download');await p.locator('#save-backup').click();
      const roundtrip=JSON.parse(fs.readFileSync(await (await pending).path(),'utf8'));
      assert.equal(roundtrip.version,fixture.backup.version);
      for(const key of ['entries','members','repayments']){
        const sorted=items=>(items||[]).slice().sort((a,b)=>String(a.id).localeCompare(String(b.id)));
        assert.deepEqual(sorted(roundtrip[key]),sorted(fixture.backup[key]),key);
      }
      await ctx.close();
    }
    console.log(JSON.stringify({browserFixtures:input.fixtures.map(f=>f.label)}));
  } finally {await browser.close();}
}
if(process.argv[2])browserProbe().catch(err=>{console.error(err);process.exitCode=1;});
else {
  const roster=input.roster;
  const quotes=input.bills.map(b=>tools.quote(b,roster));
  const states=input.states.map(s=>state(tools,s.members,s.records,s.repayments));
  process.stdout.write(JSON.stringify({quotes,states}));
}
