import assert from 'node:assert/strict';
import {indexCashflowPage,lookupCashflow} from '../docs/studio/financial-cashflow.mjs';
import {notebookCSV} from '../docs/studio/finance-notebook-csv.mjs';

const op='Net cash provided by (used in) operating activities';
const buy='Purchases of property and equipment';
const template=[['Example Inc.'],['Consolidated Statements of Cash Flows'],['(in millions of Canadian dollars)'],
  ['Years ended December 31','2024','2023'],['Operating activities'],['Net income','50','30'],
  [op,'(12.40)','1,234.11'],['Investing activities'],[buy,'(3.65)','(9.50)'],
  ['Proceeds from sales of property and equipment','7.80','19'],['Net cash from investing activities','3.15','9.50'],
  ['Financing activities'],['Net cash used in financing activities','(3.15)','(9.50)']];
function read(rows) {
  const items=rows.flatMap((cells,i)=>cells.map((str,j)=>({str,width:10,dir:'ltr',transform:[1,0,0,1,[10,175,250][j],500-10*i]})));
  return indexCashflowPage(items,9);
}
const q='2024 年经营活动产生的现金流量净额是多少？';
const custom='2024 年按经营现金流减购买固定资产现金支出计算自由现金流是多少？';
const check=(rows,query=q)=>{const t=read(rows);return t && lookupCashflow([t],query);};
const replace=(i,line)=>template.map((row,j)=>i===j?line:row);
assert.equal(check(template).fact.value,'-12.40');
assert.equal(check(template,'What was the operating cash flow in FY2023?').fact.value,'1,234.11');
assert.equal(check(template,'2024 年净经营现金流是多少？').fact.metric,'经营活动现金流量净额');
assert.equal(check(template,custom).calculation.value,'-16.05');
assert.equal(check(template,custom).fact,undefined);
assert.equal(check(template,'2024 free cash flow as operating cash flow minus cash paid for property and equipment').calculation.value,'-16.05');
assert.match(notebookCSV([check(template,custom)]),/"-12.40","-3.65","-16.05"/);
assert.equal(check(template,'2024 自由现金流是多少？').verification,'matching_excerpt');
assert.equal(check(template,'2024 年第四季度经营现金流是多少？'),null);
assert.equal(check(template,'2024 年前三季度经营现金流是多少？'),null);
assert.equal(check(template,'2024 年持续经营业务经营现金流是多少？'),null);
assert.equal(check(replace(2,['(in millions)'])),null);
assert.equal(check(replace(3,['Nine months ended December 31','2024','2023'])),null);
assert.equal(check(replace(3,['Three months and years ended December 31','2024','2023'])),null);
assert.equal(check(replace(4,['Investing activities'])),null);
assert.equal(check(replace(6,['Cash provided by operating activities before changes in working capital','122','32'])),null);
assert.equal(check(replace(6,['Net cash used in operating activities','0.1','(150)'])),null);
assert.equal(check(replace(6,['Net cash used in operating activities','(0.1)','(150)'])).fact.value,'-0.1');
assert.equal(check(replace(7,['Financing activities']),custom).verification,'matching_excerpt');
for (const row of [['Purchases of marketable securities','(3.65)','(9.50)'],
  ['Proceeds from sales of property and equipment','(3.65)','(9.50)'],
  ['Purchases of property and equipment, net','(3.65)','(9.50)'],[buy,'3.65','(9.50)'],[buy,'—','(9.50)']]) {
  assert.equal(check(replace(8,row),custom).verification,'matching_excerpt');
}
assert.equal(check([...template.slice(0,9),template[8],...template.slice(9)],custom).verification,'matching_excerpt');
assert.equal(lookupCashflow([read(template),read(template)],q),null);
console.log('PASS annual operating cash, signed outflows, selected free cash flow definition, units, sections and period guards');
