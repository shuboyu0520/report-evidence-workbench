// Compute only from two independently located cells on the same original statement row.
export function comparisonRequest(question) {
  const text = question.trim().replace(/请给出报告期、单位和原文出处。?$/, '');
  if (!/同比|较(?:上|去)年|上年同期|相比|相较|对比|比较|相差|差额|增幅|增长|减少|增加|[比和与].{0,30}(?:多|少|高|低|差)了?多少/.test(text)) return null;
  if (/环比|从上季|预测|指引|复合|平均|汇率|占比|百分点|预算/.test(text)) return null;
  const dates = [...text.matchAll(/(?:\bFY\s*)?(20\d{2})\s*(?:财年|年度|全年|年)?\s*(?:第([一二三四1-4])季度|Q([1-4]))?/gi)];
  if (dates.length < 1 || dates.length > 2) return null;
  const quarter = token => token[3] || (token[2] && String(+token[2] || '一二三四'.indexOf(token[2])+1)) || '';
  let current = dates[0];
  let prior = dates[1];
  if (prior && Number(current[1]) < Number(prior[1])) {
    const between = text.slice(current.index+current[0].length,prior.index);
    if (!/^\s*(?:和|与|到|至)\s*$/.test(between)) return null;
    [current, prior] = [prior,current];
  }
  if (prior && (Number(current[1])-1 !== Number(prior[1]) || quarter(current) !== quarter(prior))) return null;
  if (!prior && !/同比|(?:上|去)年/.test(text)) return null;
  let metric = text;
  for (const token of [...dates].reverse()) metric = metric.slice(0,token.index) + metric.slice(token.index+token[0].length);
  metric = metric.replace(/请问|请查一下|请计算|请比较|去年同期|上年同期|上一年|上年|去年|同期|相比|相较于?|对比|比较|同比|增长率|增减幅度|变化幅度|增长幅度|增幅|降幅|变动率|变化率|变动金额|变动额|差额|相比|相差|比|较|增长|增加|减少|下降|变动|变化|[多少高低差]了?多少|了多少|是多少|多少|如何|怎么样|了|和|与|至|到|的|分别|[，,、。？！?!]/g,'').trim();
  if (!metric) return null;
  return {year:Number(current[1]),quarter:quarter(current),metric};
}

function decimal(raw) {
  let value = String(raw);
  if (value.length > 85) return null;
  if (/^\(.+\)$/.test(value)) value = '-'+value.slice(1,-1);
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) return null;
  const plain = value.replaceAll(',','');
  const scale = plain.split('.')[1]?.length || 0;
  return {integer:BigInt(plain.replace('.','')),scale};
}
function show(integer, scale) {
  const negative = integer < 0n;
  const s = (negative ? -integer : integer).toString().padStart(scale+1,'0');
  const whole = (scale ? s.slice(0,-scale) : s).replace(/\B(?=(\d{3})+(?!\d))/g,',');
  return (negative ? '-' : '') + whole + (scale ? '.'+s.slice(-scale) : '');
}
export function changeIn(current, base) {
  const c = decimal(current), b = decimal(base);
  if (!c || !b) return null;
  const scale = Math.max(c.scale,b.scale);
  const currentUnits = c.integer * 10n**BigInt(scale-c.scale);
  const baseUnits = b.integer * 10n**BigInt(scale-b.scale);
  const change = currentUnits-baseUnits;
  const delta = show(change,scale);
  const subtraction = '差额 = '+current+' − ('+base+') = '+delta;
  if (baseUnits <= 0n) {
    const reason = baseUnits === 0n ? '基期为零，增长率无定义。' : '基期为负，按金额差额比较。';
    return {delta,percent:null,formula:subtraction,reason};
  }
  // Round exactly once, to two percentage points after the decimal, half away from zero.
  const magnitude = (change < 0n ? -change : change)*10000n;
  const rounded = magnitude/baseUnits + ((magnitude%baseUnits)*2n >= baseUnits ? 1n : 0n);
  const percent = show(change < 0n ? -rounded : rounded,2);
  return {delta,percent,formula:subtraction+'\n同比 = '+delta+' ÷ '+base+' × 100% ≈ '+percent+'%',reason:''};
}

function comparativeQuarter(pages, year, q) {
  const ref = y => 'Q'+q+'\\s*(?:FY\\s*)?[’\']?(?:'+y+'|'+String(y).slice(2)+')\\b';
  const labeled = new RegExp(ref(year)+'\\s*(?:vs\\.?|versus|and|/)?\\s*'+ref(year-1),'i');
  const equivalent = new RegExp('all results commentary is compared to the equivalent period in '+(year-1)+'\\b','i');
  for (const [index,lines] of pages.slice(0,10).entries()) {
    const raw = lines.join(' ').replace(/\s+/g,' ');
    const match = labeled.exec(raw) || equivalent.exec(raw);
    if (match) return {page:index+1,quote:match[0]};
  }
  return null;
}

export async function comparePeriod(request, pages, lookup) {
  const {year,quarter,metric} = request;
  const slot = quarter ? ' Q'+quarter : ' 年度';
  const current = await lookup(year+slot+'合并'+metric+'是多少？');
  if (current?.verification !== 'source_table' || !current.fact || !current.citations?.[0]?.quote) return null;
  let period = (year-1)+slot;
  let comparative = null;
  if (quarter) {
    if (current.fact.months !== 3 || !current.fact.periodEnd) return null;
    comparative = comparativeQuarter(pages,year,quarter);
    if (!comparative) return null;
    const end = current.fact.periodEnd;
    period = '截至'+(Number(end.slice(0,4))-1)+end.slice(4)+'的三个月';
  }
  const base = await lookup(period+'合并'+metric+'是多少？');
  if (base?.verification !== 'source_table' || !base.fact || !base.citations?.[0]) return null;
  const c = current.fact, b = base.fact;
  if (c.metric !== b.metric || c.unit !== b.unit || c.currency !== b.currency || c.period === b.period ||
      current.citations[0].page !== base.citations[0].page || current.citations[0].quote !== base.citations[0].quote) return null;
  if (c.months || b.months) {
    if (c.months !== b.months || !c.periodEnd || !b.periodEnd || c.periodEnd.slice(4) !== b.periodEnd.slice(4) ||
        Number(c.periodEnd.slice(0,4)) !== Number(b.periodEnd.slice(0,4))+1) return null;
  }
  const math = changeIn(c.value,b.value);
  if (!math) return null;
  const comparison = {metric:c.metric,unit:c.unit,currency:c.currency,
    base:{period:b.period,periodEnd:b.periodEnd,value:b.value},current:{period:c.period,periodEnd:c.periodEnd,value:c.value},...math};
  const unit = c.unit+'（'+c.currency+'）';
  const answer = c.metric+'同比'+(math.percent === null ? '差额为 '+math.delta+' '+unit : '变动 '+math.percent+'%')+'。\n'+
    '基期（'+b.period+'） '+b.value+' '+unit+'\n本期（'+c.period+'） '+c.value+' '+unit+
    '\n'+math.formula+(math.reason ? '。'+math.reason : '');
  const refs = [...current.citations,...base.citations,...(comparative ? [comparative] : [])];
  const citations = refs.filter((r,i) => refs.findIndex(s=>s.page===r.page && s.quote===r.quote && s.url===r.url) === i);
  return {answer,verification:'computed_comparison',comparison,citations};
}
