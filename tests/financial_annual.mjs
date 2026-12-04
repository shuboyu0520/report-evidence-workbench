import assert from 'node:assert/strict';
import {indexAnnualPage, lookupAnnualPDF} from '../docs/studio/financial-annual.mjs';

// Columns are intentionally emitted in reverse reading order, as can happen in a PDF content stream.
const page = [
  [[10,'Example Inc.']],
  [[10,'Consolidated Statements of Income']],
  [[10,'(In millions of Canadian dollars, except per share amounts)']],
  [[10,'Years ended December 31'],[150,'Notes'],[240,'2024'],[340,'2023']],
  [[10,'Net income for the year'],[150,'7'],[240,'(1,720)'],[340,'85']],
];
function read(rows) {
  const items = rows.flatMap((cells, i) => cells.map(([center,str]) => ({
    str, dir:'ltr', width:12, transform:[8,0,0,8,center - 6,180 - i * 12],
  }))).reverse();
  return indexAnnualPage(items, 2);
}
const query = '2024 年的合并净利润是多少？';
function check(rows, question = query) {
  const table = read(rows);
  return table && lookupAnnualPDF([table], {question});
}
function replaceLine(i, row) { return page.map((cells,index) => index === i ? row : cells); }
assert.match(check(page).answer, /-1,720 百万加元/);
assert.equal(check(page).citations[0].page, 2);
assert.match(check(page, 'Example 2023 年合并净利润是多少？').answer, /85 百万加元/);
assert.equal(check(page, 'Other Ltd 2023 年净利润是多少？'), null);
assert.equal(check(page, '2023 年第四季度净利润是多少？'), null);
assert.equal(check(page, '2024 与 2023 年净利润变动是多少？'), null);
assert.equal(check(replaceLine(2, [[10,'(in $ millions)']])),null);
assert.equal(check(replaceLine(2, [[10,'(In millions of Canadian dollars, except net income in US dollars)']])),null);
assert.equal(check([...page.slice(0,3), [[10,'(in thousands)']], ...page.slice(3)]),null);
assert.equal(check(replaceLine(3, [[10,'Three months ended December 31'],[240,'2024'],[340,'2023']])),null);
assert.equal(check(replaceLine(3, [[10,'Years ended December 31'],[240,'2024'],[340,'2024']])),null);
assert.equal(check(replaceLine(4, [[10,'Net income for the year'],[150,'7'],[340,'85']])),null);
assert.equal(check(replaceLine(4, [[10,'Net income per share'],[240,'4.1'],[340,'1.1']])),null);
assert.equal(check([...page, page[4]]),null);
assert.equal(check([...page, [[10,'Net income for the year'],[340,'850']]]),null);
assert.equal(check(replaceLine(1, [[10,'Adjusted consolidated statements of income']])),null);
assert.equal(lookupAnnualPDF([read(page),read(page)],{question:query}),null);
console.log('PASS annual cell, geometry, provenance, scope, period, unit and ambiguity guards');

// Year-denominated columns, a separate Notes heading and a reconciled revenue subtotal.
const hk = [
  [[10,'Consolidated Statement of Profit or Loss']],
  [[10,'For the year ended 31 March 2024']],
  [[240,'2024'],[340,'2023']],
  [[145,'Note'],[231,'HK$’000'],[331,'HK$’000']],
  [[10,'Revenues']],
  [[10,'Subscriptions'],[240,'720'],[340,'340']],
  [[10,'Support services'],[240,'100'],[340,'80']],
  [[145,'9(a)'],[240,'820'],[340,'420']],
  [[10,'Cost of sales'],[145,'8, 9'],[240,'(81)'],[340,'(37)']],
  [[10,'Profit for the year'],[145,'8'],[240,'(21)'],[340,'50']],
  [[10,'Profit attributable to owners'],[240,'18'],[340,'48']],
];
const revenue = '2024 年合并营业收入是多少？';
const rowChanged = (i, cells) => hk.map((r,j)=>i===j ? cells : r);
const subtotal = check(hk,revenue);
assert.equal(subtotal.fact.value,'820');
assert.equal(subtotal.fact.unit,'千港元');
assert.equal(subtotal.fact.periodEnd,'2024-03-31');
assert.match(subtotal.citations[0].quote,/Subscriptions 720 340[\s\S]+9\(a\) 820 420/);
assert.equal(check(hk).fact.value,'-21');
assert.equal(check(rowChanged(7,[[145,'9'],[240,'820'],[340,'419']]),revenue),null);
assert.equal(check(rowChanged(8,[[10,'General expenses'],[240,'(81)'],[340,'(37)']]),revenue),null);
assert.equal(check(rowChanged(5,[[10,'including fees'],[240,'720'],[340,'340']]),revenue),null);
assert.equal(check(rowChanged(5,[[10,'Subscriptions'],[240,'720']]),revenue),null);
assert.equal(check(rowChanged(7,[[145,'9'],[240,'820'],[340,'420'],[430,'100']]),revenue),null);
assert.equal(check(rowChanged(3,[[145,'Note'],[231,'HK$’000'],[331,'RMB’000']])),null);
assert.equal(check(rowChanged(3,[[145,'Note'],[231,'RMB’Million'],[331,"RMB'000"]])),null);
assert.equal(check(rowChanged(3,[[145,'Note'],[231,'$’000'],[331,'$’000']])),null);
assert.equal(check(rowChanged(3,[[145,'Note'],[230,'RMB’000'],[299,'RMB’000']])),null);
assert.equal(check([...hk.slice(0,2),[[10,'(Expressed in Renminbi)']],...hk.slice(2)]),null);
assert.equal(check([...hk.slice(0,2),[[10,'(In millions of Canadian dollars)']],...hk.slice(2)]),null);
assert.equal(check([[[10,'CONSOLIDATED INCOME']],[[10,'STATEMENT']],...hk.slice(1)]).fact.value,'-21');
assert.equal(check([hk[0],...hk]),null);
console.log('PASS HK column currency, signed profit, note geometry and all-years reconciled subtotal');

const combined = [
  [[10,'Consolidated Statement of Comprehensive Income']],
  [[10,'For the year ended 31 December 2024 (Expressed in RMB)']],
  [[240,'2024'],[340,'2023']],
  [[145,'Note'],[235,'Million'],[335,'Million']],
  [[10,'Operating revenue'],[145,'4']],
  [[10,'Revenue from services'],[240,'600'],[340,'300']],
  [[10,'Revenue from products'],[240,'180'],[340,'90']],
  [[240,'780'],[340,'390']],
  [[10,'Operating expenses']],
  [[10,'Profit before taxation'],[240,'150'],[340,'125']],
  [[10,'Profit for the year'],[240,'110'],[340,'95']],
  [[10,'Total comprehensive income for the year'],[240,'170'],[340,'130']],
];
const withDetails = '2024 财年合并营业收入是多少？请列出金额、币种、单位和原表页。';
const changed = (i, row) => combined.map((line, j)=>j===i ? row : line);
const combinedAnswer = check(combined,withDetails);
assert.deepEqual([combinedAnswer.fact.value,combinedAnswer.fact.currency,combinedAnswer.fact.unit],['780','CNY','百万元人民币']);
assert.equal(check(combined,query).fact.value,'110');
assert.equal(check(changed(1,[[10,'For the year ended 31 December 2024 (Presented in Hong Kong dollars)']])).fact.currency,'HKD');
assert.equal(check(changed(1,[[10,'For the year ended 31 December 2024 (Subsidiary amounts expressed in RMB)']])),null);
assert.equal(check(changed(1,[[10,'For the year ended 31 December 2024 (Expressed in USD)']])),null);
assert.equal(check(changed(3,[[145,'Note'],[240,'Million'],[335,'Thousand']])),null);
assert.equal(check(changed(3,[[145,'Note'],[240,'Million'],[300,'Million']])),null);
assert.equal(check(changed(7,[[240,'780'],[340,'380']]),withDetails),null);
assert.equal(check(changed(8,[[10,'Operating expenses'],[240,'66'],[340,'20']]),withDetails),null);
assert.equal(check(changed(10,[[10,'Profit attributable to owners'],[240,'109'],[340,'94']])),null);
assert.equal(check(combined,'2024 财年合并净利润是多少？请列出归母净利润。'),null);
const attributionPage = [...combined.slice(0,4),[[10,'Profit attributable to:']],[[10,'Owners'],[240,'109'],[340,'94']],combined[10],combined[11]];
assert.equal(check(attributionPage),null);
console.log('PASS comprehensive income, in-header currency, per-year scale, numeric subtotals, and attribution-only continuation');
