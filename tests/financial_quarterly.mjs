import assert from 'node:assert/strict';
import {indexQuarterPage, quarterContext, lookupQuarterPDF} from '../docs/studio/financial-quarterly.mjs';

// One calendar date appears twice. The columns name different durations.
const rows = [
  [[20,'Example Corporation']],
  [[20,'Consolidated Statements of Income']],
  [[20,'(In millions of dollars, except for per share amounts, unaudited)']],
  [[220,'Three months ended'],[420,'Twelve months ended']],
  [[220,'June 30'],[420,'June 30']],
  [[180,'2025'],[260,'2024'],[380,'2025'],[460,'2024']],
  [[20,'Revenue'],[180,'75'],[260,'60'],[380,'240'],[460,'210']],
];
const announcement = ['1','Example reports fourth quarter and fiscal year 2025 results',
  'The company released results for the fourth quarter and year ended June 30, 2025.',
  'All dollar amounts are in Canadian dollars unless otherwise stated.'];
function table(lines = rows) {
  const items = lines.flatMap((line,i) => line.map(([x,str]) => ({str,width:8,transform:[9,0,0,9,x-4,280 - 16*i]}))).reverse();
  return indexQuarterPage(items,6);
}
const ctx = quarterContext([announcement]);
const tab = table();
const dated = '截至2025年6月30日的三个月营业收入是多少？';
const named = '2025 财年第四季度营业收入是多少？';
const lookup = (question,context=ctx,t=tab) => lookupQuarterPDF([t],context,question);
const result = lookup(named);
assert.deepEqual([result.fact.value,result.fact.periodEnd,result.fact.months,result.fact.currency,result.fact.columnIndex],['75','2025-06-30',3,'CAD',0]);
assert.equal(result.citations[0].page,6);
assert.ok(result.citations.some(ref=>ref.quote.includes('All dollar amounts')));
assert.ok(result.citations.some(ref=>ref.quote.includes('Example reports')));
assert.equal(lookup('2025 财年营业收入是多少？').fact.value,'240');
assert.equal(lookup('Example 2025 财年第四季度营业收入是多少？').fact.value,'75');
assert.equal(lookup('Other 2025 财年第四季度营业收入是多少？'),null);
assert.equal(lookup('截至2024-06-30的十二个月营业收入是多少？').fact.value,'210');
assert.equal(lookup('截至2024-06-30的季度营业收入是多少？').fact.value,'60');
assert.equal(lookup('2025 Q2营业收入是多少？'),null);
assert.equal(lookup('2024 Q4营业收入是多少？'),null);
assert.equal(lookup('2025 年度营业收入是多少？'),null); // June is a fiscal year-end here.
assert.equal(lookup('截至2025年2月30日的三个月营业收入是多少？'),null);
assert.equal(lookup('2025年第四季度调整后营业收入是多少？'),null);
assert.equal(lookup(named,ctx,{...tab,issuer:'other'}),null);
assert.equal(lookup(dated,{...ctx,currency:null}),null);
const conflicting = quarterContext([announcement,['All dollar amounts are in United States dollars.']]);
assert.equal(lookup(dated,conflicting),null);
assert.equal(lookup(named,quarterContext([announcement,['Fourth quarter ended December 31, 2025.']])),null);
const datedOnly = {...tab,unit:{unit:'百万美元',currency:'USD'}};
assert.equal(lookup(named,quarterContext([[]]),datedOnly),null);
assert.equal(lookup(dated,quarterContext([[]]),datedOnly).fact.value,'75');
assert.equal(lookupQuarterPDF([tab,tab],ctx,named),null);
assert.equal(table(rows.map((r,i)=>i===3?[[220,'Three months ended'],[420,'Three months ended']]:r)),null);
assert.equal(table(rows.map((r,i)=>i===3?[[420,'Three months ended'],[500,'Twelve months ended']]:r)),null);
assert.equal(table(rows.map((r,i)=>i===3?[[220,'Quarter forecast'],[420,'Twelve months ended']]:r)),null);
// A fiscal year number may differ from the year of the quarter-end date.
const shifted = quarterContext([announcement.map(line=>line.replace('fiscal year 2025','fiscal year 2026'))]);
assert.match(lookup('2026 Q4营业收入是多少？',shifted).fact.period,/2026 财年第四季度，截至 2025-06-30 的三个月/);
assert.equal(lookup(named,shifted),null);
console.log('PASS mixed periods, source-bound currency, fiscal quarter mapping and ambiguity guards');
