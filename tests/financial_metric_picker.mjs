import assert from 'node:assert/strict';
import test from 'node:test';
import {indexTaggedAnnual,lookupTaggedAnnual,listMetricChoices} from '../docs/studio/financial-metric-picker.mjs';

const table=['口径：合并','期间：年度','单位：百万美元','币种：USD','项目|2025|2023','净利润|5|(2)'];
const question='2023 年度合并净利润是多少？';
const find=(pages,q=question,company='')=>lookupTaggedAnnual(indexTaggedAnnual(pages),{question:q,company});

test('tagged cells preserve scope, folded currency spelling, signed value and original physical page',()=>{
 const a=find([[],[...table,'币种：usd']]);
 assert.deepEqual(a.fact,{period:'2023 年度',metric:'净利润',currency:'USD',unit:'百万美元',value:'-2'});
 assert.equal(a.citations[0].page,2);
 assert.match(a.citations[0].quote,/净利润\|5\|\(2\)/);
 assert.equal(find([table],question,'净利润').fact.value,'-2');
 assert.equal(find([table],'Example '+question,'Example').fact.value,'-2');
 assert.equal(find([table],'Other '+question,'Example'),null);
});

test('conflicting periods, currencies, years, duplicate values and missing group scope are excluded',()=>{
 for(const pages of [[table.concat('期间：季度')],[table.concat('币种：AUD')],[table.map(s=>s.replace('币种：USD','币种：CNY'))],
   [table.map(s=>s.replace('项目|2025|2023','项目|2023|2023'))],[table,table],[table.filter(s=>!s.includes('合并'))]]) assert.equal(find(pages),null);
 assert.equal(find([table.filter(s=>!s.includes('合并'))],'2023 年净利润是多少？').fact.value,'-2');
});

test('choices require one verified source-table result and skip uncertain amounts',async()=>{
 const active={taggedAnnual:indexTaggedAnnual([table]),quarterTables:[{periods:[{end:'2025-06-30',months:3},{end:'2025-06-30',months:9}],facts:[{label:'营业收入',values:['10','12']}]}]};
 const signal=new AbortController().signal;
 const qs=await listMetricChoices(active,async q=>q.includes('营业收入')?{verification:'matching_excerpt'}:find([table],q),signal);
 assert.deepEqual(qs.map(c=>[c.period,c.metric]),[['2025 年度','净利润'],['2023 年度','净利润']]);
 assert.ok(!qs.some(c=>c.question.includes('2024')));
 await assert.rejects(listMetricChoices(active,()=>null,AbortSignal.abort()),{name:'AbortError'});
});
