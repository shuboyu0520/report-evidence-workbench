import assert from 'node:assert/strict';
import {changeIn,comparisonRequest,comparePeriod} from '../docs/studio/financial-comparison.mjs';
import {notebookCSV} from '../docs/studio/finance-notebook-csv.mjs';

assert.equal(changeIn('5,481','5,335').percent,'2.74');
assert.equal(changeIn('28,884','248,274').percent,'-88.37');
assert.equal(changeIn('1.200','1.119').delta,'0.081');
assert.equal(changeIn('1.005','1').percent,'0.50');
assert.equal(changeIn('201','20,000').percent,'-99.00'); // -98.995%, ties away from zero
assert.equal(changeIn('0.20001','0.2').percent,'0.01');
assert.equal(changeIn('9007199254740993.01','9007199254740992.99').delta,'0.02');
assert.equal(changeIn('132','(3,460)').percent,null);
assert.equal(changeIn('132','(3,460)').delta,'3,592');
assert.equal(changeIn('0.0','0.00').percent,null);
assert.equal(changeIn('10','—'),null);
assert.equal(comparisonRequest('2024年Q3营收比2023年Q4增长多少？'),null);
assert.equal(comparisonRequest('2024年与2021年净利润同比增长多少？'),null);
assert.equal(comparisonRequest('2024年净利润环比增长多少？'),null);
assert.equal(comparisonRequest('2023年净利润比2024年增长多少？'),null);
assert.equal(comparisonRequest('2024年净利润的差额是多少？'),null);
assert.equal(comparisonRequest('2024年净利润比2023年多了多少？').metric,'净利润');
assert.equal(comparisonRequest('2024年第四季度营业收入同比增长多少？').quarter,'4');
const point = (year,value,unit='万元',row='同一合并原表行')=>({verification:'source_table',
  fact:{period:year+'年度',metric:'净利润',value,unit,currency:'CNY'},citations:[{page:1,quote:row}]});
const req = comparisonRequest('2024年度净利润较2023年度增长多少？');
const compare = async (a,b)=>comparePeriod(req,[[]],async q=>q.includes('2024')?a:b);
const positive=await compare(point(2024,'20'),point(2023,'10'));
assert.equal(positive.verification,'computed_comparison');
assert.equal(positive.fact,undefined);
assert.equal(positive.comparison.percent,'100.00');
assert.match(notebookCSV([{comparison:positive.comparison}]), /"净利润","","万元","CNY"/);
assert.equal(await compare(point(2024,'20'),null),null);
assert.equal(await compare(point(2024,'20'),point(2023,'10','亿元')),null);
assert.equal(await compare(point(2024,'20'),point(2023,'10','万元','分部原表')),null);
const misplaced=point(2023,'8');misplaced.fact.months=12;misplaced.fact.periodEnd='2023-06-30';
const later=point(2024,'9');later.fact.months=12;later.fact.periodEnd='2024-12-31';
assert.equal(await compare(later,misplaced),null);
assert.equal(await comparePeriod(comparisonRequest('2024年第四季度净利润同比多少？'),[['no prior quarter name']],async ()=>later),null);
console.log('PASS fixed-point arithmetic, signed baselines, compatible periods, source guards and spreadsheet fields');
