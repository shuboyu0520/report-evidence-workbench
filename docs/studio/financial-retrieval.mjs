// Reading aids for the daily edition. A matching passage supplies context, not a verified amount.
const topics = [
  {
    query:/债券.{0,18}利息收入|利息收入.{0,16}债券|bond interest income/i,
    name:'债券利息收入',
    subject:/债券|债务证券|固定收益证券|\b(?:bonds?|debt securities|fixed[- ]income securities|treasury (?:bills?|notes?))\b/i,
    detail:/利息收入|票息收入|\b(?:interest (?:income|earned|revenue)|coupon (?:interest|income))\b/i,
    both:true,
  },
  {
    query:/政府(?:债券?|证券)|地方债|市政债|国债|主权债|government (?:bonds?|securities)|treasury securities/i,
    name:'政府债券持仓',
    subject:/政府(?:债券?|证券)|国债|主权债|政府及机构债|\b(?:government (?:debt |fixed[- ]income )?(?:securities|bonds?|notes?)|treasury (?:securities|bonds?|notes?|bills?)|sovereign (?:bonds?|debt)|(?:U\.?S\.?|foreign|domestic) government and agenc(?:y|ies)|(?:state and municipal|municipal) (?:bonds?|securities))\b/i,
    detail:/账面|持仓|公允价值|摊余成本|\b(?:carrying (?:amount|value)|amorti[sz]ed cost|fair value|held.to.maturity|available.for.sale)\b/i,
    table:/摊余成本|公允价值|账面价值|\b(?:amorti[sz]ed (?:cost|for)|fair value|carrying (?:amount|value))\b/i,
    holdings:true,
  },
  {
    query:/支付服务收入|支付.{0,4}手续费|支付结算|支付处理|清算费用|payment processing revenue/i,
    name:'支付业务披露',
    subject:/支付(?:服务|处理|结算|业务)|清算服务|\b(?:payment (?:processing|services|solutions|network)|payments (?:business|services|revenue)|merchant acquiring|instant payments?|transaction processing services)\b/i,
    detail:/收入|手续费|费用|营收|\b(?:revenues?|fees?|income|costs?|expenses?|segment)\b/i,
    segment:/商户服务分部|发卡服务分部|\b(?:merchant|issuer) (?:solutions|services)\b/i,
    table:/分部收入|分部营收|收入分拆|\b(?:disaggregation of (?:our )?revenues?|reportable segments?|segment revenues?|revenues? (?:by|from contracts)|note\s+\d+\s*[—–:-]\s*revenues?)\b/i,
    heading:/^(?:note\s+\d+\s*[—–:.-]\s*(?:revenues?|segment information)\b|附注.{0,8}(?:营业收入|分部信息))/i,
    category:/^\s*(?:(?:data|transaction) processing|(?:international )?transaction|services?) revenues?\b/i,
  },
];

function excerpt(lines, index, anchor) {
  const line = lines[index];
  const start = Math.max(0, line.search(anchor) - 150);
  const end = Math.min(line.length, start + 460);
  const hit = (start ? '…' : '') + line.slice(start, end) + (end < line.length ? '…' : '');
  return [lines[index-1]?.slice(-190), hit, lines[index+1]?.slice(0,190)].filter(Boolean).join('\n');
}

const mixedGovernment = /政府及机构债|\bgovernment and agenc(?:y|ies)\b/i;
const localGovernment = /\b(?:U\.?S\.?|federal|national)(?: government)? (?:and|&) (?:state (?:and|&) )?local government (?:securities|bonds?|obligations?)\b|美国(?:和|及|与)地方政府(?:债券|证券)/i;
const pension = /员工.{0,9}(?:福利计划|养老金)|(?:employee benefits? plans?|defined benefit (?:pension )?plans?|(?:pension|postretirement)(?: and other postretirement)? (?:benefits|plan assets))\b/i;
const investments = /(?:^|\s)(?:\d+\.\s+investments\b|schedule\s+i\b.*investments|(?:total\s+)?fixed maturit(?:y|ies) (?:securities|available)|amount at which shown on (?:the )?balance sheet)|投资明细|可供出售债券/i;
const custody = /监管要求|抵押品要求|\b(?:clearing agenc(?:y|ies)|central clearing|regulatory requirements?|collateral pledged|securities (?:lent|borrowed))\b/i;
const collateralTable = /collateral (?:held|received|pledged|posted)|(?:under|for) securities lending agreements|securities lending (?:transactions|payable)|收到的抵押品|证券借贷抵押品/i;
const lossSubset = /in (?:a continuous |an? )?unrealized loss position|continuous gross unrealized losses|处于(?:未实现亏损|浮亏)/i;
const paymentNetwork = /支付网络|银行卡收单|\b(?:payment networks?|payments? processing|payment services|card networks?|merchant acquiring)\b/i;
const processingRow = /^(?:(?:data|transaction) processing|(?:international )?transaction) revenues?\b/i;
const explicitPure = /纯(?:美国)?国债|只(?:含|看)(?:美国)?国债|(?:排除|不含|不包括).{0,12}(?:机构|市政|地方政府)|excluding agenc|treasur(?:y|ies) only/i;

const paymentQuery = /支付|刷卡|银行卡网络|收单|收款平台|payment network|card network|card transactions?/i;
const feeQuestion = /向(?:谁|哪)|哪些客户|谁.{0,8}(?:付|交|收)费|收取.{0,6}(?:手续)?费|收费|刷卡费|计费|fee (?:basis|calculation)|who (?:pays|is charged)/i;
const categoryQuestion = /(?:增值(?:服务|业务)|value[- ]added services)/i;
const incomeQuestion = /利息|收益|投资收入|interest|investment income/i;
const shortQuestion = /短期|短债|短线|short[- ](?:term|duration)/i;
const bondQuestion = /固定期限|定期投资|固定收益|债券|债务证券|fixed maturit|fixed[- ]income|bonds?/i;
const depositQuestion = /定期(?:存款|存单)|time deposits?|term deposits?/i;
const otherInterestQuestion = /其他利息|其它利息|other interest/i;
const monetaryLine = /\d[\d,.]*\)?\s+(?:[$€£]\s*(?:\(|\d|—)|\(?\d[\d,]*\.\d{2}\b|\d[\d,]*\s*$)/;

function searchIntent(q) {
  if (categoryQuestion.test(q) && /网络|network/i.test(q) && /收入|营收|revenue/i.test(q)) return 'categories';
  if (paymentQuery.test(q) && feeQuestion.test(q)) return 'fees';
  if (incomeQuestion.test(q) && shortQuestion.test(q) && (bondQuestion.test(q) || depositQuestion.test(q) || otherInterestQuestion.test(q))) return 'interest';
  return '';
}

const feeSource = /(?:charg(?:e|es|ed|ing)\s+(?:[^.;]{0,32}\s+)?fees?\s+to|fees?\s+(?:(?:we |is |are )?charg(?:e|ed)|(?:received|collected|earned) from)|(?:discount|merchant service)\s+(?:fee|rate|revenue)|向.{1,20}收取.{0,6}费)/i;
const parties = /\b(?:issuers?|acquirers?|merchants?|financial institutions?|card[- ]issuing banks?|merchant acquiring banks?)\b|发卡方|发卡机构|收单方|收单机构|商户/i;
const feeBasis = /\b(?:(?:gross |total )?(?:dollar |purchase |transaction |payment |sales |processing )?volume|number of (?:switched |payment )?transactions|(?:transaction|purchase) (?:amount|value)|percentage of (?:the |each )?(?:transaction|purchase|sales)|transaction[- ]based fees?)\b|交易(?:金额|笔数|量)|交易额/i;
const feeBusiness = /\b(?:payments? networks?|card networks?|switching|payment cards?|card transactions?|merchant (?:discount|acqui\w+)|card (?:purchase|spending)|discount (?:revenue|rate))\b|支付网络|刷卡|收单/i;

function feePassages(lines) {
  const hits=[];
  for (let i=0;i<lines.length;i++) {
    const first=lines[i];
    if (!/fee|charg|discount|收费|收取/i.test(first)) continue;
    for (let end=i;end<Math.min(i+5,lines.length);end++) {
      const quote=lines.slice(i,end+1).join('\n');
      if (quote.length>950) break;
      const joined=quote.replace(/\s+/g,' ');
      if (!(feeSource.test(joined) && parties.test(joined) && feeBasis.test(joined) && feeBusiness.test(joined))) continue;
      if (/\b(?:interchange fees? (?:are |is )?(?:paid|payable) by|fees? (?:we )?(?:pay|paid) to|fees? paid to us by our subsidiaries)\b/i.test(joined)) break;
      const heading=lines.slice(Math.max(i-28,0),i+1).some(l=>/^(?:note\s+\d+[. —–:-]+revenues?\b|revenue recognition\b)/i.test(l));
      const paired=/(?:customers? \((?:[^)]{0,50})?(?:issuers?|acquirers?)|(?:charg(?:ed|es?|ing)|received from).{0,40}merchants?)/i.test(joined);
      const direct=/based (?:primarily )?(?:on|upon)|percentage of|proportion of|按交易/i.test(joined);
      hits.push({quote,score:20+(heading?8:0)+(paired?6:0)+(direct?4:0)-(end-i)*0.2});
      break;
    }
  }
  return hits;
}

const categoryRows = [
  /^(?:payments? network(?: services)?|支付网络(?:服务)?)(?:\s|[:：])/i,
  /^(?:value[- ]added (?:services|solutions)(?: and (?:services|solutions))?|增值(?:服务|业务))(?:\s|[:：])/i,
];
const termSecurity = /^(?:fixed maturit(?:y|ies)(?: securities)?|fixed[- ]income (?:securities|investments)|bonds?(?: and debentures)?|debt securities|固定期限证券|固定收益证券|债券)(?:\s|[:：])/i;
const shortInvestment = /^(?:short[- ]term (?:investments|securities|bonds)|短期(?:投资|证券|债券))(?:\s|[:：])/i;
const termDeposit = /^(?:(?:time|term) deposits?|certificates of deposit|定期(?:存款|存单))(?:\s|[:：])/i;
const otherInterest = /^(?:other interest(?: income| earned)?|其[他它]利息(?:收入)?)(?:\s|[:：])/i;
const incomeHeading = /^(?:(?:[a-z]\)|\d+[.)]|note \d+\s*[.—–:-])\s*)?(?:(?:net |gross |components of (?:net )?)?investment income\b|income from investments\b|(?:净)?投资收益|投资收入)|(?:components of|sources of|composition of) (?:net )?investment income/i;
const revenueHeading = /^.{0,24}revenues? by (?:business|category|type)|disaggregat(?:ed|ion of).{0,35}revenues?|按(?:业务|类别)列示(?:营业)?收入/i;
const competingHeading = /(?:fair value|amorti[sz]ed cost|investments? (?:at |carried at )?(?:cost|fair value)|net (?:realized|unrealized) (?:gains|losses)|investment holdings|公允价值|摊余成本)/i;

function tablePassages(lines,kind,q) {
  const patterns=kind==='categories' ? categoryRows : [shortInvestment];
  if (kind==='interest') {
    if (bondQuestion.test(q)) patterns.push(termSecurity);
    if (depositQuestion.test(q)) patterns.push(termDeposit);
    if (otherInterestQuestion.test(q)) patterns.push(otherInterest);
  }
  const headingPattern=kind==='categories'?revenueHeading:incomeHeading;
  const hits=[];
  for (let i=0;i<lines.length;i++) {
    if (!(patterns[0].test(lines[i]) && monetaryLine.test(lines[i]))) continue;
    const start=Math.max(0,i-8), end=Math.min(lines.length,i+9);
    const positions=patterns.map(p=>lines.findIndex((row,n)=>n>=start && n<end && p.test(row) && monetaryLine.test(row)));
    if (positions.includes(-1)) continue;
    const first=Math.min(...positions), last=Math.max(...positions);
    let head=first-1;
    while(head>=Math.max(0,first-12) && !headingPattern.test(lines[head])) head--;
    if (head<Math.max(0,first-12)) continue;
    if (kind==='interest' && lines.slice(head+1,last+1).some(l=>competingHeading.test(l))) continue;
    const window=lines.slice(head,last+1);
    const text=window.length<=12 && window.join('\n').length<=850
      ? window.join('\n')
      : [lines[head],'…',...positions.sort((a,b)=>a-b).map(n=>lines[n])].join('\n');
    if (text.length>960) continue;
    const note=lines.some(l=>/^(?:note\s+\d+\b|notes to (?:the )?consolidated financial statements|财务报表附注)/i.test(l));
    hits.push({quote:text,score:35+(note?7:0)-(last-first)*0.15});
  }
  return hits;
}

function intentPassages(pages,question,kind) {
  const hits=[];
  for (const [page,raw] of pages.entries()) {
    const lines=raw.map(s=>s.trim().replace(/[ \t]+/g,' ')).filter(Boolean);
    if (kind==='interest' && pension.test(lines.slice(0,24).join(' '))) continue;
    const candidates=kind==='fees'?feePassages(lines):tablePassages(lines,kind,question);
    if (candidates.length) hits.push({...candidates.sort((a,b)=>b.score-a.score)[0],page:page+1});
  }
  const citations=hits.sort((a,b)=>b.score-a.score).slice(0,3).map(({page,quote})=>({page,quote}));
  const name={fees:'支付网络的收费对象与计费依据',categories:'支付网络及增值服务的收入分类',interest:'投资收入按来源列示的明细'}[kind];
  return {verification:citations.length?'matching_excerpt':'insufficient_evidence',citations,
    answer:citations.length?'找到'+name+'的原文。请打开引用页核对披露口径。':'未在这份资料中定位到同时覆盖'+name+'的原文。'};
}

export function findDisclosurePassages(pages, question) {
  const kind = searchIntent(question.normalize('NFKC'));
  if (kind) return intentPassages(pages,question,kind);
  const topic = topics.find(t => t.query.test(question.normalize('NFKC')));
  if (!topic) return null;
  const hits = [];
  const inPayments = topic.category && pages.some(lines=>lines.some(line=>paymentNetwork.test(line)));
  const wantsPension = /员工.{0,6}(?:退休|养老|福利)|养老金计划|employee (?:pension|benefit)|pension (?:plan|fund)/i.test(question);
  const wantsCollateral = /抵押品|担保品|证券借贷|collateral|securities lending/i.test(question);
  const wantsLossPositions = /未实现亏损|未实现损失|浮亏|unrealized loss/i.test(question);
  const monetaryRow = monetaryLine;
  for (const [page, rawLines] of pages.entries()) {
    const lines = rawLines.map(line=>line.trim().replace(/[ \t]+/g,' ')).filter(Boolean);
    const pageText = lines.join(' ');
    const portfolioTable = topic.holdings && investments.test(pageText);
    const pensionPage = topic.holdings && pension.test(lines.slice(0,24).join(' '));
    if (pensionPage && !wantsPension) continue;
    if (topic.holdings && !wantsLossPositions && lossSubset.test(lines.slice(0,9).join(' '))) continue;
    for (const [index, line] of lines.entries()) {
      const isCategory = inPayments && topic.category.test(line);
      const anchor = topic.subject.test(line) ? topic.subject : topic.segment?.test(line) ? topic.segment : isCategory ? topic.category : null;
      if (!anchor) continue;
      const nearby = lines.slice(Math.max(0,index-7),index+12);
      const neighborhood = nearby.join(' ');
      const table = Boolean(topic.table?.test(neighborhood));
      const hasFigures = nearby.some(row=>monetaryRow.test(row));
      const heading = topic.heading && lines.slice(Math.max(0,index-16),index+1).find(row=>topic.heading.test(row));
      // A segment name alone is also common in descriptions of products for sale.
      if (anchor === topic.segment && !(table && hasFigures)) continue;
      if (anchor === topic.category && !(hasFigures && nearby.some(row=>processingRow.test(row)))) continue;
      if (topic.holdings && custody.test(neighborhood) && !(portfolioTable && monetaryRow.test(line))) continue;
      if (topic.holdings && !wantsCollateral && collateralTable.test(lines.slice(Math.max(index-12,0),index+2).join(' '))) continue;
      if (topic.holdings && explicitPure.test(question) && !((table || portfolioTable) && monetaryRow.test(line))) continue;
      let passage = excerpt(lines, index, anchor);
      if (topic.holdings && monetaryRow.test(line)) {
        const captions=lines.slice(Math.max(0,index-12),index).filter(row=>topic.table.test(row));
        const caption=captions.at(-1);
        if (caption && !passage.includes(caption)) passage=caption.slice(0,160)+'\n…\n'+passage;
      }
      if (heading && !passage.includes(heading)) passage = heading.slice(0,100)+'\n…\n'+passage;
      const sameLine = topic.detail.test(line);
      const adjacent = topic.detail.test(passage);
      if (topic.both && !adjacent) continue;
      const amountRow = monetaryRow.test(line);
      const score = (sameLine ? 5 : adjacent ? 3 : 0) + (amountRow ? 5 : 0)
        + (table && hasFigures ? 9 : 0) + (heading && table && hasFigures ? 12 : 0)
        + (portfolioTable && amountRow ? 18 : 0) + (wantsPension && pensionPage ? 18 : 0)
        + (isCategory && heading && amountRow ? 16 : 0)
        + (topic.holdings && localGovernment.test(line) && amountRow && table ? 16 : 0);
      hits.push({page,quote:passage,score,mixed:topic.holdings && mixedGovernment.test(line),
        local:topic.holdings && localGovernment.test(line),category:isCategory});
    }
  }
  hits.sort((a,b) => b.score-a.score);
  const selected = [];
  for (const hit of hits) {
    if (selected.some(p=>p.page===hit.page)) continue;
    selected.push(hit);
    if (selected.length === 3) break;
  }
  const citations = selected.map(hit=>({page:hit.page+1,quote:hit.quote}));
  let explanation = '可打开对应页核对披露范围、报表期间和金额。';
  if (selected.some(hit=>hit.mixed))
    explanation = explicitPure.test(question) ? '表中政府券与机构券合并披露。仅凭合并行无法确定纯国债余额。' : '原表含政府券与机构券的合并行。核对时请区分券种、摊余成本和账面计量栏。';
  if (selected.some(hit=>hit.local))
    explanation = explicitPure.test(question) ? '原表将美国及地方政府证券合并列示，无法确定这行中纯美国国债的公允价值。' : '原表将美国与地方政府证券合并列示。请按原表的公允价值或摊余成本栏目核对。';
  if (selected.some(hit=>hit.category))
    explanation = '原表按收入类别列示。确认可报告分部时，还需核对分部附注。';
  return {
    answer:citations.length
      ? '找到与' + topic.name + '相关的原文。' + explanation
      : '在这份资料中没有定位到与' + topic.name + '直接相关的原文。可补充投资、分部或会计政策附注再查。',
    verification:citations.length ? 'matching_excerpt' : 'insufficient_evidence',
    citations,
  };
}
