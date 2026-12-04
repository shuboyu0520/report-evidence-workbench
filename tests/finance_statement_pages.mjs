import assert from 'node:assert/strict';
import {indexStatementPassages,lookupStatementPassage} from '../docs/studio/finance-statement-pages.mjs';
const sheet=[
  [[80,'Consolidated Statement of Profit or Loss']],
  [[75,'Year ended 30 June'],[250,'2024'],[350,'2023']],
  [[250,'53 WEEKS'],[350,'52 WEEKS']],
  [[145,'Note'],[250,'$M'],[350,'$M']],
  [[50,'Revenue'],[145,'4.1'],[250,'12'],[350,'11']],
  [[50,'Profit for the period'],[250,'3'],[350,'2']],
  [[50,'Profit attributable to equity holders'],[250,'1'],[350,'1']],
];
function read(rows,size=[0,0,450,700]) {
  return indexStatementPassages(rows.flatMap((r,i)=>r.map(([x,str])=>({
    str,dir:'ltr',width:12,transform:[8,0,0,8,x-6,650-i*15]}))),5,size);
}
const primary=read(sheet), q='2024 年集团净利润是多少？';
const found=lookupStatementPassage([primary],q);
assert.equal(found.verification,'matching_excerpt');
assert.equal(found.fact,undefined);
assert.match(found.answer,/52 周与 53 周/);
assert.match(found.citations[0].quote,/Profit for the period 3 2/);
assert.doesNotMatch(found.citations[0].quote,/equity holders/);
assert.equal(found.citations[0].page,5);
assert.equal(lookupStatementPassage([primary],'2024 年归母净利润是多少？'),null);
assert.equal(lookupStatementPassage([primary],'2024 Q2 营业收入是多少？'),null);
assert.equal(lookupStatementPassage([primary],'2020 年净利润是多少？'),null);
assert.equal(lookupStatementPassage([primary],'2024 年净利润率是多少？'),null);
assert.equal(read([[[50,'Adjusted Income Statement']],...sheet.slice(1)]),null);
assert.equal(read([[[50,'Income Statement']],...sheet.slice(1)]),null);
assert.equal(read([[[50,'Parent company']],...sheet]),null);
assert.equal(read([sheet[0],[[50,'Three months ended'],[250,'2024'],[350,'2023']],...sheet.slice(2)]),null);
const spread=sheet.map((line,i)=>[...line,...(i===0?[[650,'Consolidated Statement of Other']]:
  i===4?[[610,'Share of joint venture income'],[840,'999999']]:[])]);
const spreadRow=lookupStatementPassage([read(spread,[0,0,980,700])],'2024 年营业收入是多少？').citations[0].quote;
assert.match(spreadRow,/Revenue 4.1 12 11/);
assert.doesNotMatch(spreadRow,/joint venture|999999/);
console.log('PASS formal statement page navigation, consolidated scope, source-only evidence, split-page and unequal-week guards');

// Two unequal printed leaves plus a navigation rail. The statement title is left of the physical midpoint.
const right=[
  [[480,'Consolidated Financial Statements']],
  [[65,'Contents'],[480,'Income Statement']],
  [[480,'For the 52 weeks ended 28 June 2026']],
  [[80,'Income Statement'],[740,'2026'],[810,'2025']],
  [[700,'Notes'],[740,'$m'],[810,'$m']],
  [[80,'Segment information'],[485,'Total operating revenue'],[740,'61'],[810,'54'],[900,'Related markets']],
  [[80,'Changes in equity'],[485,'Profit for the period'],[740,'8'],[810,'7'],[900,'Group disclosures']],
];
const wide=rows=>read(rows,[0,0,1000,630]);
const rightTable=wide(right),rightRev=lookupStatementPassage([rightTable],'公司 2026 财年的合并营业总收入是多少？');
assert.equal(rightRev.verification,'matching_excerpt');
assert.equal(rightRev.fact,undefined);
assert.match(rightRev.citations[0].quote,/Consolidated Financial Statements[\s\S]+2026 2025[\s\S]+Total operating revenue 61 54/);
assert.doesNotMatch(rightRev.citations[0].quote,/Contents|Related markets|Segment information/);
assert.ok(lookupStatementPassage([rightTable],'公司 2026 财年的合并净利润是多少？'));
assert.equal(lookupStatementPassage([rightTable],'母公司 2026 财年的净利润是多少？'),null);
assert.equal(lookupStatementPassage([rightTable],'公司 2026 财年的合并利润率是多少？'),null);
assert.equal(lookupStatementPassage([rightTable],'公司 2026 年的净利润是多少？只要分部数据'),null);
assert.equal(wide(right.map((row,i)=>i===0?[[70,'Consolidated Financial Statements']]:row)),null);
assert.equal(wide(right.map((row,i)=>i===2?[[480,'For the six months ended 28 June 2026']]:row)),null);
assert.equal(wide(right.map((row,i)=>i===3?[[740,'2026'],[810,'2026']]:row)),null);
const both=sheet.map(row=>[...row,...row.map(([x,txt])=>[x+480,txt])]);
assert.equal(wide(both),null);
const fullWidth=sheet.map(row=>row.map(([x,txt])=>[x>=250?x+420:x,txt]));
assert.ok(wide(fullWidth)?.findings.some(f=>f.metric==='净利润'));
assert.equal(wide(fullWidth.map((row,i)=>i===0?[...row,[580,'Segment results']]:row)),null);
assert.equal(wide(fullWidth.map((row,i)=>i===1?row.slice(1):row)),null);
console.log('PASS right-hand original statement with rail, cross-column false matches, dates, ownership, and multiple competing statements');
