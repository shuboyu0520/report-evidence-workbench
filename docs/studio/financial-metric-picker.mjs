// Tagged annual TXT tables and question choices share the same indexed cells.
const taggedFields = [
  ['营业收入', /^(?:营业(?:总)?收入|营收|(?:total |net )?revenues?)$/i],
  ['净利润', /^(?:净利润|净收益|net income|profit for the year)$/i],
  ['归母净利润', /^(?:归母净利润|归属于母公司股东的净利润)$/],
  ['营业成本', /^(?:营业成本|cost of revenues?)$/i],
  ['经营现金流', /^(?:经营现金流|经营活动产生的现金流量净额|cash from operations)$/i],
];
const key = (year,label) => year+'|'+label;
const denomination = [
  ['CNY',/人民币|人民幣|CNY|RMB/i],['USD',/美元|美金|USD|US\$/i],
  ['AUD',/澳元|澳币|澳幣|AUD/i],['HKD',/港元|港币|港幣|HKD/i],
  ['TWD',/台币|台幣|臺幣|台元|TWD/i],['EUR',/欧元|歐元|EUR/i],
];

export function indexTaggedAnnual(pages) {
  const index=new Map();
  for (const [n,lines] of pages.entries()) {
    if (!lines.some(line=>/^(?:单位|币种)[：:]/.test(line))) continue;
    const tags=lines.filter(line=>/^(口径|期间|单位|币种)[：:]/.test(line));
    const values=name=>new Set(tags.filter(line=>line.startsWith(name)).map(line=>line.slice(3).trim()));
    const units=values('单位'), currencies=new Set([...values('币种')].map(currency=>currency.toUpperCase()));
    if (units.size!==1 || currencies.size!==1) continue;
    const [unit]=units,[currency]=currencies;
    if (!unit || unit.length>30 || !denomination.some(([code])=>code===currency) ||
      denomination.some(([code,pattern])=>code!==currency && pattern.test(unit))) continue;
    const scopes=tags.filter(line=>line.startsWith('口径'));
    const consolidated=scopes.length===1 && /^口径[：:]\s*合并$/.test(scopes[0]);
    const annual=tags.some(line=>/^期间[：:]\s*年度$/.test(line));
    if (values('期间').size>1 || (values('期间').size && !annual)) continue;
    let header;
    for (const line of lines) {
      if (!line.includes('|')) { header=null; continue; }
      const cells=line.split('|').map(s=>s.trim());
      if (!cells[0]) cells.shift();
      if (!cells.at(-1)) cells.pop();
      if (/^(项目|指标|科目|metric|item)$/i.test(cells[0])) {
        const dates=cells.slice(1);
        const valid=annual?/^20\d{2}(?:\s*年(?:度)?)?$/:/^20\d{2}\s*年度$/;
        header=dates.length && dates.every(y=>valid.test(y)) ? {years:dates.map(y=>y.slice(0,4)),line} : null;
        continue;
      }
      const label=taggedFields.find(([,rx])=>rx.test(cells[0]))?.[0];
      if (!header || cells.length!==header.years.length+1 || !label) continue;
      for (const [i,year] of header.years.entries()) {
        if (header.years.indexOf(year)!==header.years.lastIndexOf(year)) continue;
        const value=cells[i+1].replace(/^\(([^()]+)\)$/,'-$1');
        if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) continue;
        const id=key(year,label);
        const record=index.get(id)||{year,label};
        const cell={unit,currency:currency.toUpperCase(),value,page:n+1,header:header.line,line,tags};
        record.any=Object.hasOwn(record,'any')?null:cell;
        if (consolidated) record.group=Object.hasOwn(record,'group')?null:cell;
        index.set(id,record);
      }
    }
  }
  return index;
}

export function lookupTaggedAnnual(index,{question,company}) {
  const years=[...new Set(question.match(/\b20\d{2}\b/g)||[])];
  if (years.length!==1) return null;
  const metricOf=text=>text.replace(/[。？！？，、:：?]/g,' ').trim()
    .replace(/请给出(?:报告期|币种|单位|原文出处|原文依据|原表|和|\s)+$/u,'')
    .replace(/^(?:请问|请查一下|查一下|获取|查询)\s*/u,'').replace(/\s*20\d{2}\s*(?:年年度|年度|年)?\s*/u,' ')
    .replace(/(?:集团|合并)/g,' ').replace(/(?:是?多少|是多少|的金额)\s*$/u,'').trim();
  const term=metricOf(question);
  let label=taggedFields.find(([,rx])=>rx.test(term))?.[0];
  if (!label && company && question.startsWith(company)) {
    const rest=metricOf(question.slice(company.length));
    label=taggedFields.find(([,rx])=>rx.test(rest))?.[0];
  }
  const year=years[0], rec=index.get(key(year,label));
  const cell=/合并|集团/.test(question)?rec?.group:rec?.any;
  if (!cell) return null;
  const {unit,currency,value,page}=cell;
  return {answer:year+' 年'+label+'为 '+value+' '+unit+'（'+currency+'）。',verification:'source_table',
    fact:{period:year+' 年度',metric:label,value,unit,currency},
    citations:[{page,quote:[...cell.tags,cell.header,cell.line].join('\n')}]};
}

export async function listMetricChoices(active, lookup, signal) {
  const candidates=new Map();
  function add(period,sortDate,metric,question) {
    if (!candidates.has(question)) candidates.set(question,{period,sortDate,metric,question});
  }
  function annual(year,label,group=true) {
    add(year+' 年度',year+'-12-31',label,year+' 年度'+(group?'合并':'')+label+'是多少？');
  }
  for (const rec of active.taggedAnnual.values()) {
    if (rec.group || rec.any) annual(rec.year,rec.label,Boolean(rec.group));
  }
  for (const table of [...(active.annualTables||[]),...(active.cashTables||[])]) {
    if (!table.currency) continue;
    for (const row of table.facts) if (row.values) {
      for (const year of table.years) annual(year,row.label);
    }
  }
  for (const table of active.quarterTables||[]) {
    for (const row of table.facts) if (row.values) {
      for (const {months,end} of table.periods) {
        if (months!==3 && months!==12) continue;
        const duration=months===3?'三个月':'十二个月';
        const period='截至 '+end+' 的'+duration;
        add(period,end,row.label,'截至'+end+'的'+duration+'合并'+row.label+'是多少？');
      }
    }
  }
  const result=[];
  for (const choice of candidates.values()) {
    signal.throwIfAborted();
    const answer=await lookup(choice.question);
    if (answer?.verification==='source_table' && answer.fact?.metric===choice.metric) result.push(choice);
  }
  return result.sort((a,b)=>b.sortDate.localeCompare(a.sortDate)||a.period.localeCompare(b.period,'zh-CN'));
}
