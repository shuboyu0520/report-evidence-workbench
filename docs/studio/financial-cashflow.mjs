import {indexAnnualPage,lookupAnnualPDF} from './financial-annual.mjs';
import {changeIn} from './financial-comparison.mjs';

const operating = '经营活动现金流量净额';
const purchase = '购买固定资产现金支出';
const operatingQuery = /^(?:净经营现金流|经营现金流(?:量?净额)?|经营活动(?:产生的?)?(?:净现金流|现金流(?:量)?净额|现金流)|运营现金流|(?:net )?(?:operating cash flows?|cash (?:flows? )?from (?:operations|operating activities))|net cash provided by operating activities)$/i;
const operatingRow = /^(?:net )?cash (?:flows? )?(?:from|generated (?:from|by)|provided by(?: \(used (?:in|for)\))?|used (?:in|for)(?: \(provided by\))?) operating activities$/i;
const purchaseRow = /^(?:purchases? of|payments (?:for|to acquire)|cash paid (?:for|to acquire)) (?:property (?:and|&) equipment|property,? plant (?:and|&) equipment)$/i;
const fields = [
  [operating,operatingQuery,operatingRow,'operating'],
  [purchase,/^购买固定资产现金支出$/,purchaseRow,'investing'],
];
const layout = {fields,title:/^consolidated statements? of cash flows?$/i,
  section(line) {
    return /^(?:cash flows? (?:from|for) )?(operating|investing|financing) activities\s*:?$/i.exec(line)?.[1].toLowerCase();
  }};

export function indexCashflowPage(items,page) {
  if (!items.some(item=>/statements? of cash flows?/i.test(item.str || ''))) return null;
  return indexAnnualPage(items,page,layout);
}

function request(question) {
  const years = question.match(/20\d{2}/g) || [];
  if (years.length !== 1) return null;
  let metric = question.replace(/请给出报告期、单位和原文出处。?$/,'')
    .replace(/[。？?!！]/g,'').trim().replace(/^(?:请问|请查一下|查询|what (?:was|is)|how much (?:was|is))\s*/i,'')
    .replace(/(?:\b(?:for|in|during)\s+)?(?:the\s+)?(?:(?:fiscal year|FY)\s*)?20\d{2}\s*(?:财年|年度|全年|年)?/i,'')
    .replace(/(?:集团|合并|的)/g,'').replace(/(?:是多少|为多少|多少)$/,'').trim();
  metric = metric.replace(/^the\s+/i,'').trim();
  return {year:years[0],metric};
}

const baseFCF = /^(?:自由现金流(?:量)?|free cash flow|FCF)$/i;
const formula = /^(?:按)?(?:经营现金流|经营活动现金流量净额)(?:减去?|扣除)购买固定资产现金支出(?:口径)?(?:计算)?[，,\s]*自由现金流(?:量)?$/;
const englishFormula = /^free cash flow (?:as|using) operating cash flow (?:minus|less) cash (?:paid|spent) (?:for|on) property and equipment$/i;

export function lookupCashflow(tables,question) {
  const query = request(question);
  if (!query) return null;
  const {year,metric} = query;
  const calculated = formula.test(metric.replace(/\s/g,'')) || englishFormula.test(metric);
  const generic = baseFCF.test(metric);
  const raw = lookupAnnualPDF(tables,{question:year+'年度合并'+(generic || calculated ? operating : metric)+'是多少？'},fields);
  if (!raw) return null;
  const row = raw.citations[0].quote.split('\n').at(-1);
  // A positive unsigned magnitude under an outflow-only caption has ambiguous sign.
  if (/^(?:net )?cash (?:flows? )?used (?:in|for) operating activities/i.test(row) &&
    !raw.fact.value.startsWith('-') && /[1-9]/.test(raw.fact.value)) return null;
  if (!generic && !calculated) return raw.fact.metric === operating ? raw : null;
  const capex = lookupAnnualPDF(tables,{question:year+'年度合并'+purchase+'是多少？'},fields);
  if (!capex || raw.citations[0].page !== capex.citations[0].page ||
    !raw.fact.periodEnd || raw.fact.periodEnd !== capex.fact.periodEnd || raw.fact.currency !== capex.fact.currency ||
    raw.fact.unit !== capex.fact.unit || !/^-|^0(?:\.0+)?$/.test(capex.fact.value)) {
    return {verification:'matching_excerpt',localOnly:calculated,citations:raw.citations,
      answer:'已找到该年度的经营现金流，但无法从同一张现金流量表确定购买固定资产的现金支出。请核对报告中的自由现金流定义和资本支出明细。'};
  }
  const first=raw.citations[0], second=capex.citations[0];
  const citations=[{page:first.page,quote:first.quote+'\n'+second.quote.split('\n').at(-1)}];
  if (generic) return {verification:'matching_excerpt',citations,
    answer:'已找到经营活动现金流量净额和购买固定资产支出。自由现金流的定义可能因公司而异。要按这两项计算，可问“'+year+' 年按经营现金流减购买固定资产现金支出计算自由现金流是多少？”'};
  const magnitude=capex.fact.value.replace(/^-/,'');
  const value=changeIn(raw.fact.value,magnitude)?.delta;
  if (value === undefined) return null;
  const equation=raw.fact.value+' − '+magnitude+' = '+value;
  const calculation={metric:'自由现金流（经营现金流减购买固定资产现金支出）',period:raw.fact.period,periodEnd:raw.fact.periodEnd,
    currency:raw.fact.currency,unit:raw.fact.unit,operating:raw.fact.value,purchases:capex.fact.value,value,formula:equation};
  return {verification:'cashflow_calculation',calculation,citations,
    answer:calculation.period+'，按所选口径计算的自由现金流为 '+value+' '+calculation.unit+'（'+calculation.currency+'）。\n'+
      '经营活动现金流量净额 '+raw.fact.value+'，购买固定资产的原表现金流为 '+capex.fact.value+'。\n'+
      '经营活动净现金流减购买固定资产现金支出 = '+equation+'（'+calculation.unit+'）。'};
}
