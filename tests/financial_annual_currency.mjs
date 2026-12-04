import assert from 'node:assert/strict';
import {indexAnnualPage,linkAnnualCurrency,lookupAnnualPDF} from '../docs/studio/financial-annual.mjs';

function index(caption) {
  const lines=[['Example Inc.'],['Consolidated Statements of Income'],['For the Years Ended'],['December 31,'],
    ['','2024','2023'],[caption],['Net income .....................','1,111','(124)'],
    ['Net income attributable to Example Inc.','980','(100)'],
    ['Net income available to common shareholders','970','(112)']];
  const items=lines.flatMap((line,i)=>line.flatMap((str,j)=>str?[{str,width:12,dir:'ltr',transform:[1,0,0,1,[12,180,275][j],500-i*13]}]:[]));
  return indexAnnualPage(items,8);
}
const q={question:'2024 年合并净利润是多少？',locateIncomeRow:true};
function run(refs,caption='(in millions, except per share data)',issuer='Example Inc.') {
  const t=index(caption);const pages=[[issuer],...refs.map(t=>[t])];
  linkAnnualCurrency([t],pages);return lookupAnnualPDF([t],q);
}
const standalone=run([],'(thousands of United States dollars, except per share amounts)');
assert.equal(standalone.fact.value,'1,111');assert.equal(standalone.fact.unit,'千美元');
assert.equal(standalone.fact.periodEnd,'2024-12-31');assert.equal(standalone.citations.length,1);
const explicit=run(['Operating results may fluctuate relative to our reporting currency, the U.S. dollar.']);
assert.equal(explicit.fact.currency,'USD');assert.equal(explicit.citations[1].page,2);assert.equal(explicit.citations[0].page,8);
assert.match(explicit.citations[0].quote,/Net income \.+ 1,111/);
assert.equal(run(['Our consolidated financial statements are presented in Canadian dollars.']).fact.unit,'百万加元');
for(const refs of [[],['The functional currency of our subsidiary is the U.S. dollar.'],['The exchange rate is 1.5 Canadian dollars.'],
  ['Our reporting currency is U.S. dollars.','Our reporting currency is Canadian dollars.'],
  ['Our reporting currency is U.S. dollars or Canadian dollars depending on the example.'],
  ['Formerly our reporting currency was euros. Our reporting currency is Japanese yen.']]) {
  const result=run(refs);
  assert.equal(result.verification,'matching_excerpt');assert.equal(result.fact,undefined);assert.equal(result.citations[0].page,8);
}
assert.equal(run(['Our reporting currency is U.S. dollars.'],undefined,'A different issuer').fact,undefined);
const t=index('(in millions)');linkAnnualCurrency([t,index('(in millions)')],[['Example Inc.'],['Our reporting currency is U.S. dollars.']]);
assert.equal(t.currency,undefined);
assert.equal(lookupAnnualPDF([t],{question:'2024年归母净利润是多少？',locateIncomeRow:true}),null);
console.log('PASS net income scope, separated headers, dotted row, explicit sourced currencies, conflicting and absent evidence');
