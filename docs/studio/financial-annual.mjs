// A native PDF table lookup. Keep the layout coordinates until each number is tied to a year.
const title = /^consolidated (?:statements? of (?:(?:income|earnings|operations|profit or loss)(?: and (?:other )?comprehensive (?:income|loss)(?: \((?:income|loss)\))?)?|comprehensive income)|income statements?)$/i;
const annual = /\b(?:years?|(?:twelve|12) months) ended\b/i;
const excluded = /\b(?:quarter(?:ly)?|(?:three|six|nine|3|6|9) months|interim|unaudited pro forma|pro forma|adjusted|non[- ]?gaap|forecast|budget|projected|segment|parent company)\b/i;
const month = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const dateText = '(?:' + month + '\\.?\\s+\\d{1,2}|\\d{1,2}\\s+' + month + '\\.?)';
const yearCell = new RegExp('^(?:' + dateText + ',?\\s+)?(20\\d{2})$', 'i');
const clean = value => value.replace(/\s+/g, ' ').trim();
export const rowText = row => clean(row.map(cell => cell.text).join(' '));
export const fields = [
  ['营业收入', /^(?:营业(?:总)?收入|营收|收入|(?:total |net )?revenues?)$/i, /^(?:(?:total|net|operating) )?revenues?$/i],
  ['营业成本', /^(?:营业成本|cost of (?:revenues?|sales))$/i, /^cost of (?:revenues?|sales)$/i],
  ['毛利润', /^(?:毛利(?:润)?|gross profit)$/i, /^gross profit$/i],
  ['营业利润', /^(?:营业利润|经营利润|operating (?:income|profit))$/i, /^(?:operating (?:profit|income(?: \(loss\))?)|income(?: \(loss\))? from operations)$/i],
  ['净利润', /^(?:净利润|净收益|net income)$/i, /^(?:net (?:income|earnings)(?: \(loss\))?(?: for the (?:year|period))?|profit for the year)$/i],
];

export function declaredUnit(line) {
  // A naked dollar sign, or a note discussing another currency, cannot establish reporting currency.
  const match = /^\(?(?:amounts |expressed )?in (?:((?:U\.?S\.?\s*\$|USD|CAD|C\$))\s*(millions|thousands)|(millions|thousands) of (U\.?S\.?|United States|Canadian) dollars)(?:,? except (?:(?:shares?|shares? data|shares? amounts) and )?per share (?:amounts|data))?\)?$/i.exec(line);
  if (!match) return null;
  const currency = /^(?:CAD|C\$|Canadian)$/i.test(match[1] || match[4]) ? 'CAD' : 'USD';
  const unit = ((match[2] || match[3]).toLowerCase() === 'millions' ? '百万' : '千') + (currency === 'CAD' ? '加元' : '美元');
  return {unit, currency};
}

export function positionedRows(items) {
  const cells = items.filter(item => item.str?.trim() && item.dir !== 'ttb' &&
      Math.abs(item.transform[1]) < .01 && Math.abs(item.transform[2]) < .01 && item.width > 0)
    .map(item => ({text:clean(item.str), x:item.transform[4] + item.width / 2, y:item.transform[5]}))
    .sort((a,b) => b.y - a.y);
  const rows = [];
  for (const cell of cells) {
    let row = rows.at(-1);
    if (!row || row[0].y - cell.y > 1.5) { row = []; rows.push(row); }
    row.push(cell);
  }
  return rows.map(row => row.sort((a,b) => a.x - b.x));
}

function parseCell(parts) {
  const value = parts.join(' ').trim().replace(/^\$\s*/, '').replace(/^−/, '-');
  if (!/^(?:-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\(\s*(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?\s*\))$/.test(value)) return null;
  return value.startsWith('(') ? '-' + value.slice(1,-1).trim() : value;
}

function datedEnd(text) {
  const first = new RegExp('(' + month + ')\\.?\\s+(\\d{1,2})\\b','i').exec(text);
  const last = new RegExp('\\b(\\d{1,2})\\s+(' + month + ')\\.?\\b','i').exec(text);
  const name = first?.[1] || last?.[2], day = Number(first?.[2] || last?.[1]);
  if (!name) return null;
  const mon = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(name.slice(0,3).toLowerCase());
  return {mon,day};
}

// HK-listed issuers commonly print the denomination separately under each year.
// Require an explicit, matching currency and scale at every column center.
function columnDenomination(row, dates, captions) {
  if (!row) return null;
  const labels = row.filter(cell => !/^notes?$/i.test(cell.text));
  if (labels.length !== dates.length) return null;
  const spacing = Math.min(...dates.slice(1).map((cell,i) => cell.x-dates[i].x));
  const explicitCurrency = new RegExp('^(?:(?:for (?:the )?)?year ended '+dateText+',?\\s+20\\d{2}\\s+)?\\(?(?:expressed|presented) in (RMB|CNY|renminbi|HKD|Hong Kong dollars?)\\)?$','i');
  const captionNames = captions.filter(text=>/expressed in|presented in|reporting currency/i.test(text));
  const stated = captionNames.length === 1 && explicitCurrency.exec(captionNames[0]);
  const pattern = /^(?:(RMB|CNY|HKD|HK\$)\s*['’ʼ]?\s*)?(000|thousands?|millions?)$/i;
  let denomination;
  for (const [i,cell] of labels.entries()) {
    const match = pattern.exec(cell.text);
    if (!match || Math.abs(cell.x-dates[i].x) > .35*spacing) return null;
    // Plain scales in year columns are usable only with an explicit reporting currency on this header.
    const name = match[1] || (stated && stated[1]);
    if (!name) return null;
    const currency = /^(?:HK|Hong Kong)/i.test(name) ? 'HKD' : 'CNY';
    const large = /^million/i.test(match[2]);
    const unit = currency === 'CNY' ? (large ? '百万元人民币' : '千元人民币') : (large ? '百万港元' : '千港元');
    if (denomination && unit !== denomination.unit) return null;
    denomination = {currency,unit};
  }
  return denomination;
}

export function indexAnnualPage(items, page, layout) {
  if (items.length > 12000 || !items.some(i => /consolidated/i.test(i.str || ''))) return null;
  const rows = positionedRows(items);
  const texts = rows.map(rowText);
  const heading = layout?.title || title;
  const starts = texts.flatMap((text,i) => heading.test(text) ? [{start:i,end:i}] :
    (!layout && heading.test(text+' '+(texts[i+1] || '')) ? [{start:i,end:i+1}] : []));
  if (starts.length !== 1) return null;
  const {start,end} = starts[0];
  // A separate attribution or OCI continuation can repeat net profit without being the income statement.
  if (!layout && /statements? of comprehensive income$/i.test(texts.slice(start,end+1).join(' ')) &&
      !texts.slice(end+1).some(line=>/^profit (?:before (?:tax|income tax)(?:ation)?|from operations)\b/i.test(line))) return null;
  const headEnd = Math.min(end + 8, rows.length);
  const header = rows.findIndex((row, i) => i > end && i < headEnd && row.filter(cell => yearCell.test(cell.text)).length >= 2);
  if (header < 0) return null;
  const headerText = texts.slice(start, header + 1).join(' ');
  if (!annual.test(headerText) || excluded.test(texts.slice(Math.max(0,start - 2), header + 1).join(' '))) return null;
  // Some income statements print their denomination immediately below the year columns.
  const dates = rows[header].filter(cell => yearCell.test(cell.text));
  const years = dates.map(cell => cell.text.match(yearCell)[1]);
  if (years.length < 2 || years.length > 4 || new Set(years).size !== years.length) return null;
  const columnUnit = layout ? null : columnDenomination(rows[header+1], dates, texts.slice(end+1,header));
  if (columnUnit) {
    for (const line of texts.slice(end + 1,header)) {
      if (!/expressed in|presented in|reporting currency/i.test(line)) continue;
      const declarations = [...line.matchAll(/\b(?:renminbi|CNY|RMB|HKD|Hong Kong dollars?|USD|CAD|US dollars?|Canadian dollars?)\b/gi)];
      if (!declarations.length || declarations.some(([name]) =>
        !(columnUnit.currency === 'CNY' ? /^(renminbi|CNY|RMB)$/i : /^(HKD|Hong Kong dollars?)$/i).test(name))) return null;
    }
  }
  const afterYears = !layout && (columnUnit || /^\(?(?:in )?(?:thousands|millions)\b/i.test(texts[header+1] || ''));
  const captionEnd = afterYears ? header+1 : header;
  const unitLines = texts.slice(end + 1, columnUnit ? header+1 : captionEnd + 1).filter(line => /\b(?:thousands|millions|billions|dollars)\b/i.test(line));
  if (columnUnit && unitLines.some(line=>!/\b(?:expressed|presented) in Hong Kong dollars?\)?$/i.test(line) || /\b(?:thousands?|millions?|billions?)\b/i.test(line))) return null;
  if (!layout && !columnUnit && /(?:RMB|CNY|HKD|HK\$|USD|CAD|\$)\s*['’ʼ]?\s*(?:000|(?:million|thousand)s?)/i.test(texts[header+1] || '')) return null;
  const caption = unitLines.length === 1 ? unitLines[0] : '';
  const unit = columnUnit || declaredUnit(caption) || (!layout && declaredUnit(caption.replace(/^(\(?)(thousands|millions) of /i,'$1in $2 of '))) ||
    (!layout && /^\(in (thousands|millions)(?:, except per share (?:amounts|data))?\)$/i.exec(caption)?.[1]);
  if (!unit) return null;
  const noteHeading = cell => /^notes?$/i.test(cell.text);
  const notes = rows[header].find(noteHeading) || (columnUnit && rows[header+1].find(noteHeading));
  if (notes && notes.x >= dates[0].x - (dates[1].x-dates[0].x)/2) return null;
  const extra = rows[header].filter(cell => !dates.includes(cell) && !noteHeading(cell));
  if (extra.length && !new RegExp('^(?:for (?:the )?)?(?:years?|(?:twelve|12) months) ended(?: '+dateText+',?)?$','i').test(rowText(extra))) return null;
  const facts = alignedFacts(rows,texts,captionEnd,dates,notes,layout,Boolean(columnUnit));
  if (!facts) return null;
  const preceding = texts[start - 1] || '';
  const issuer = /^.{2,70}\b(?:inc|corp|corporation|limited|plc|ltd)\.?$/i.test(preceding) ? preceding : '';
  // Comparisons require matching year ends. Prefer the date above the individual value column.
  const commonHeader = [...texts.slice(start,header),rowText(extra)].join(' ');
  const commonDates = [...commonHeader.matchAll(new RegExp('(?:years?|(?:twelve|12) months) ended\\s+('+dateText+')','gi'))].map(match=>datedEnd(match[1]));
  const commonDate = commonDates.every(value=>value?.day===commonDates[0]?.day && value?.mon===commonDates[0]?.mon) ? commonDates[0] : null;
  const ends = dates.map((cell,i) => {
    const match = datedEnd(cell.text) || commonDate;
    if (!match) return null;
    const date = new Date(Date.UTC(+years[i],match.mon,match.day));
    return date.getUTCMonth() === match.mon ? date.toISOString().slice(0,10) : null;
  });
  return {page,...(typeof unit==='string' ? {scale:unit.toLowerCase()} : unit),issuer,years,ends,facts,header:texts.slice(start,captionEnd+1).join('\n')};
}

export function alignedFacts(rows, texts, header, dates, notes, layout, allowRevenueSubtotal = false) {
  const gaps = dates.slice(1).map((cell,i) => cell.x - dates[i].x);
  if (Math.min(...gaps) < 25) return null;
  const bounds = [dates[0].x - gaps[0] / 2, ...gaps.map((gap,i) => dates[i].x + gap / 2), dates.at(-1).x + gaps.at(-1) / 2];
  const facts = [];
  const labelOf = row => rowText(row.filter(cell => cell.x < bounds[0] &&
    !(notes && Math.abs(cell.x - notes.x) <= 12 && /^\d+(?:\([a-z\d]+\))?(?:\s*,\s*\d+(?:\([a-z\d]+\))?)*$/i.test(cell.text))));
  const valuesOf = row => {
    if (row.some(cell => cell.x >= bounds.at(-1))) return null;
    const values = dates.map((_,j) => parseCell(row.filter(cell => cell.x >= bounds[j] && cell.x < bounds[j+1]).map(cell => cell.text)));
    return values.every(value => value !== null) ? values : null;
  };
  function revenueSubtotal(start) {
    const sums = dates.map(()=>0n);
    const seen = new Set();
    for (let i = start+1; i < rows.length-1 && i <= start+13; i++) {
      const label = labelOf(rows[i]);
      const values = valuesOf(rows[i]);
      if (!values || values.some(value => !/^[\d,]{1,24}$/.test(value))) return null;
      const integers = values.map(value => BigInt(value.replaceAll(',','')));
      if (!label) {
        const next = labelOf(rows[i+1]);
        const expenseBoundary = /^cost of (revenues?|sales)$/i.test(next) ||
          (/^operating expenses$/i.test(next) && !rows[i+1].some(cell=>cell.x>=bounds[0]));
        if (seen.size >= 2 && expenseBoundary &&
            integers.every((value,j) => sums[j] === value)) {
          return {label:'营业收入',values,row:texts.slice(start,i+1).join('\n')};
        }
        return null;
      }
      if (!/[a-z]/i.test(label) || /\b(?:total|subtotal|including|less|cost|profit|margin|attributable|adjusted|earnings)\b/i.test(label) ||
          fields.some(([, ,match])=>match.test(label)) || seen.has(label.toLowerCase())) return null;
      seen.add(label.toLowerCase());
      integers.forEach((value,j)=>{ sums[j] += value; });
    }
    return null;
  }
  let section;
  for (let i = header + 1; i < rows.length; i++) {
    const line = texts[i];
    if (/^(?:see (?:the )?accompanying notes|the accompanying notes|(?:condensed )?consolidated statements? of|notes? to (?:the )?consolidated|supplemental information|reconciliation)/i.test(line)) break;
    if (excluded.test(line) || /^\(?(?:(?:amounts|expressed) )?in .*\b(?:thousands|millions|billions|dollars)\b/i.test(line)) break;
    const heading = layout?.section?.(line);
    if (heading) { section = heading; continue; }
    const row = rows[i];
    const label = labelOf(row);
    const field = (layout?.fields || fields).find(([name, , lineMatch,group]) => (!group || group === section) &&
      lineMatch.test(name === '净利润' ? label.replace(/\s*[.·]{2,}\s*$/,'').trim() : label));
    if (!field) continue;
    const values = valuesOf(row);
    const subtotal = allowRevenueSubtotal && /^(?:operating )?revenues?$/i.test(label) && !row.some(cell=>cell.x>=bounds[0]) && revenueSubtotal(i);
    facts.push(subtotal || {label:field[0],values,row:line});
  }
  return facts;
}

// A bare scale may borrow currency only for a single consolidated income statement,
// with the same issuer named near the front and an explicit reporting-currency declaration.
export function linkAnnualCurrency(tables,pages) {
  if (tables.length !== 1) return;
  const table = tables[0];
  if (!table.scale || !table.issuer) return;
  const issuer = clean(table.issuer).toLowerCase().replace(/\.$/,'');
  if (!pages.slice(0,12).some(lines=>clean(lines.join(' ')).toLowerCase().includes(issuer))) return;
  const unitName = '(U\\.?S\\.? dollars?|United States dollars?|Canadian dollars?|Australian dollars?|euros?|British pounds?|renminbi|Japanese yen|Swiss francs?)';
  const marker = new RegExp('(?:\\bour reporting currency(?: is|,)(?: the)?\\s+|\\b(?:our|the company[’\']s) consolidated financial statements (?:are|have been) (?:presented|expressed|reported) in\\s+)'+unitName+'\\b','gi');
  let chosen;
  for (const [index,lines] of pages.entries()) {
    const pageText=clean(lines.join(' '));
    for (const match of pageText.matchAll(marker)) {
      const near=pageText.slice(Math.max(0,match.index-120),match.index);
      if (/\b(?:subsidiar(?:y|ies)|previously|formerly|until|changed from|predecessor|acquiree|hypothetical)\b[^.;]{0,90}$/i.test(near)) return;
      const after=pageText.slice(match.index+match[0].length,match.index+match[0].length+55);
      if (/^\s*(?:or\b|for (?:the|our) (?:subsidiary|segment)|if\b|until\b)/i.test(after)) return;
      const currency = /^(?:U\.?S\.?|United States) dollar/i.test(match[1]) ? 'USD' :
        /^Canadian dollar/i.test(match[1]) ? 'CAD' : null;
      if (!currency || (chosen && chosen.currency !== currency)) return;
      chosen ??= {currency,source:{page:index+1,quote:match[0]}};
    }
  }
  if (!chosen) return;
  table.currency=chosen.currency;
  table.unit=(table.scale === 'millions' ? '百万' : '千')+(chosen.currency === 'USD' ? '美元' : '加元');
  table.currencySource=chosen.source;
}

export function lookupAnnualPDF(tables, {question,locateIncomeRow = false}, options = fields) {
  const askedYears = question.match(/20\d{2}/g) || [];
  if (askedYears.length !== 1) return null;
  const year = askedYears[0];
  const outputField = '(?:金额|币种|单位|报告期|期间|原文出处|原文页码?|原表页码?)';
  const requestedFormat = new RegExp('(?:请|并请|并)(?:给出|列出|注明|附上)'+outputField+'(?:(?:、|，|,|和|及|与)'+outputField+')*[。！!]?$', 'u');
  const phrase = question
    .replace(requestedFormat, '').replace(/[。，,？?！!]/g, '').trim()
    .replace(/^(?:请问|请查一下|查询|这家公司|该公司)\s*/, '').replace(new RegExp('(?:\\bFY\\s*)?' + year + '\\s*(?:财年|年度|年)?', 'i'), '')
    .replace(/(?:合并|集团|的)/g, '').replace(/(?:是多少|为多少|多少)$/, '').trim();
  const matches = [];
  for (const tab of tables) {
    const column = tab.years.indexOf(year);
    if (column < 0) continue;
    let metric = phrase;
    if (tab.issuer) {
      const shortName = tab.issuer.replace(/\s+(?:inc|corp|corporation|limited|plc|ltd)\.?$/i,'');
      const prefix = [tab.issuer,shortName].find(name => metric.toLowerCase().startsWith(name.toLowerCase()));
      if (prefix) metric = metric.slice(prefix.length).trim();
    }
    const requested = options.find(([,query]) => query.test(metric));
    if (!requested || (tab.currencySource && requested[0] !== '净利润')) continue;
    for (const fact of tab.facts.filter(row => row.label === requested[0])) {
      if ((!tab.currency || !fact.values) && locateIncomeRow && requested[0] === '净利润') {
        const reason = !fact.values ? '该行金额与年份列未能逐项对齐。' :
          '表头仅列明单位为'+(tab.scale === 'millions' ? '百万' : '千')+'，尚未确认报表币种。';
        matches.push({verification:'matching_excerpt',answer:'已定位 '+year+' 年合并利润表的净利润原文。'+reason+'可打开原表核对。',
          citations:[{page:tab.page,quote:tab.header+'\n'+fact.row}]});
        continue;
      }
      if (!tab.currency) continue;
      if (!fact.values) return null;
      matches.push({answer:year + ' 年' + fact.label + '为 ' + fact.values[column] + ' ' + tab.unit + '（' + tab.currency + '）。',
        verification:'source_table', fact:{period:year + ' 财年', periodEnd:tab.ends[column],months:12,value:fact.values[column], metric:fact.label, unit:tab.unit, currency:tab.currency},
        citations:[{page:tab.page, quote:tab.header + '\n' + fact.row},...(tab.currencySource ? [tab.currencySource] : [])]});
    }
  }
  return matches.length === 1 ? matches[0] : null;
}
