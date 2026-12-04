import {alignedFacts, declaredUnit, fields, positionedRows, rowText} from './financial-annual.mjs';

const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const ordinals = ['first','second','third','fourth'];
const numberNames = '一二三四';
const monthDay = '(' + months.join('|') + ')\\s+(\\d{1,2})';
const parseMonthDay = new RegExp('^' + monthDay + ',?$', 'i');
const dateText = monthDay + ',?\\s+(20\\d{2})';
const digits = value => String(value).padStart(2,'0');
function endDate(year, month, day) {
  const date = new Date(Date.UTC(+year, month - 1, +day));
  return date.getUTCFullYear() === +year && date.getUTCMonth() === month - 1 && date.getUTCDate() === +day
    ? year + '-' + digits(month) + '-' + digits(day) : '';
}
function monthNumber(name) { return months.findIndex(month => month.toLowerCase() === name.toLowerCase()) + 1; }
function issuerKey(name) { return name.toLowerCase().replace(/\b(?:inc|corp|corporation|plc|ltd|limited)\.?$/,'').replace(/[^a-z0-9]/g,''); }

export function quarterContext(pages) {
  const intro = (pages[0] || []).slice(0,8).join(' ').replace(/\s+/g,' ');
  const title = /\b(?:reports?|announces?) (first|second|third|fourth) quarter\s+(?:and\s+)?(?:(?:fiscal(?: year)?|full year)\s+)?(20\d{2})\s+(?:financial\s+)?results\b/i.exec(intro);
  const coverName = title ? intro.slice(0,title.index).trim().replace(/^(?:page )?\d+\s+/i,'') : '';
  const coverIssuer = issuerKey(coverName);
  const fiscal = [];
  const currencies = [];
  for (const [i,lines] of pages.entries()) {
    const text = lines.join(' ').replace(/\s+/g, ' ');
    // Only a document-wide declaration can supply a missing table currency.
    for (const m of text.matchAll(/\ball dollar amounts (?:are|(?:in this (?:press |earnings )?release )?are expressed) in ([a-z.]+(?: [a-z.]+){0,2}?) dollars\b([^.;]*)/gi)) {
      const currency = /^Canadian$/i.test(m[1]) ? 'CAD' : /^(?:U\.?S\.?|United States)$/i.test(m[1]) ? 'USD' : '';
      const defaultApplies = /^(?: unless (?:otherwise|specifically) (?:stated|noted|specified))?(?: and are unaudited)?$/i.test(m[2]);
      currencies.push({currency:defaultApplies ? currency : '',page:i+1,quote:m[0]});
    }
    if (!title || i > 6) continue;
    const q = title[1].toLowerCase();
    const definition = new RegExp('\\b' + q + ' quarter(?: and (?:fiscal )?year| (?:refers? to|was|is) the three months)? ended ' + dateText, 'gi');
    for (const m of text.matchAll(definition)) {
      const end = endDate(m[3],monthNumber(m[1]),m[2]);
      if (end) fiscal.push({end,quarter:ordinals.indexOf(q)+1,year:title[2],
        citations:[{page:1,quote:coverName+' '+title[0]},{page:i+1,quote:m[0]}]});
    }
  }
  return {coverIssuer,coverName,fiscal:new Set(fiscal.map(f => f.end)).size === 1 ? fiscal[0] : null,
    currency:new Set(currencies.map(c => c.currency)).size === 1 ? currencies[0] : null};
}

const duration = /^(?:for (?:the )?)?(three months|quarter|six months|nine months|twelve months|years?) ended(?: (.+))?$/i;
const lengths = {'three months':3,quarter:3,'six months':6,'nine months':9,'twelve months':12,year:12,years:12};
export function indexQuarterPage(items, page) {
  if (items.length > 12000 || !items.some(i => /three months|quarter ended/i.test(i.str || ''))) return null;
  const rows = positionedRows(items);
  const texts = rows.map(rowText);
  const title = /^(?:interim )?(?:condensed )?consolidated (?:statements? of (?:income|operations|earnings)|income statements?)$/i;
  const start = texts.findIndex(t => title.test(t));
  if (start < 0 || texts.filter(t => title.test(t)).length !== 1) return null;
  const yearRow = rows.findIndex((row,i) => i > start && i < start+10 && row.length >= 2 && row.every(c => /^20\d{2}$/.test(c.text)));
  if (yearRow < 0) return null;
  const block = texts.slice(start,yearRow+1);
  if (/non[- ]?gaap|forecast|pro forma|adjusted|segment|budget/i.test(texts.slice(Math.max(0,start-2),yearRow+1).join(' '))) return null;
  const unitLines = block.filter(t => /\b(?:thousands|millions|billions|dollars)\b/i.test(t));
  if (unitLines.length !== 1) return null;
  const unitLine = unitLines[0].replace(/,? unaudited\)$/i,')').replace(/except for per share/i,'except per share');
  const unit = declaredUnit(unitLine);
  const generic = /^\(in (millions|thousands) of dollars(?:, except (?:share and )?per share (?:amounts|data))?\)$/i.exec(unitLine);
  if (!unit && !generic) return null;
  const spans = rows.map((row,i) => i > start && i < yearRow && row.every(c => duration.test(c.text)) ? i : -1).filter(i => i >= 0);
  if (spans.length !== 1 || yearRow - spans[0] > 2) return null;
  const headers = rows[spans[0]];
  const dates = rows[yearRow];
  if (headers.length > 2 || dates.length !== 2 * headers.length) return null;
  const periods = [];
  for (const [group, heading] of headers.entries()) {
    const d = duration.exec(heading.text);
    const cols = dates.slice(group*2,group*2+2);
    const distance = cols[1].x - cols[0].x;
    if (cols[0].text === cols[1].text || distance < 25 || Math.abs(heading.x - (cols[0].x + cols[1].x)/2) > distance * .52) return null;
    let dateLabel = d[2];
    if (!dateLabel) {
      const dayRow = rows[spans[0]+1];
      if (spans[0]+1 === yearRow || dayRow.length !== headers.length || Math.abs(dayRow[group].x - heading.x) > distance * .6) return null;
      dateLabel = dayRow[group].text;
    } else if (spans[0]+1 !== yearRow) return null;
    const md = parseMonthDay.exec(dateLabel);
    if (!md) return null;
    for (const c of cols) {
      const end = endDate(c.text,monthNumber(md[1]),md[2]);
      if (!end) return null;
      periods.push({end, months:lengths[d[1].toLowerCase()]});
    }
  }
  if (!periods.some(p => p.months === 3) || new Set(periods.map(p => p.end + '/' + p.months)).size !== periods.length) return null;
  const facts = alignedFacts(rows,texts,yearRow,dates,null);
  if (!facts) return null;
  const issuerName = texts[start-1] || '';
  return {page,issuerName,issuer:issuerKey(issuerName),unit,generic:generic?.[1].toLowerCase(),periods,facts,header:block.join('\n')};
}

function request(question, fiscal, names) {
  const q = question.replace(/请给出报告期、单位和原文出处。?$/, '').replace(/[？?！!。]/g,'').trim()
    .replace(/^(?:请问|请查一下|查询|这家公司|该公司)\s*/, '');
  const dated = /截至\s*(20\d{2})(?:年|-)(\d{1,2})(?:月|-)(\d{1,2})日?\s*(?:的)?(三个月|3个月|季度|十二个月|12个月)/.exec(q);
  const ordinal = /(?:FY\s*)?(20\d{2})\s*(?:财年|年)?\s*(?:第([一二三四1-4])季度|Q([1-4]))/i.exec(q);
  const year = /(20\d{2})\s*(年度|财年|全年)/.exec(q);
  const token = dated || ordinal || year;
  if (!token) return null;
  let metric = q.replace(token[0],'').replace(/(?:合并|集团|的)/g, '').replace(/(?:是多少|为多少|多少)$/,'').trim();
  const name = names.find(n => n && metric.toLowerCase().startsWith(n.toLowerCase()));
  if (name) metric = metric.slice(name.length).trim();
  const field = fields.find(([,pattern]) => pattern.test(metric));
  if (!field) return null;
  if (dated) return {label:field[0],end:endDate(dated[1],+dated[2],dated[3]),months:/^(十二|12)/.test(dated[4]) ? 12 : 3};
  if (ordinal) {
    const number = +ordinal[3] || +ordinal[2] || numberNames.indexOf(ordinal[2]) + 1;
    if (!fiscal || fiscal.year !== ordinal[1] || fiscal.quarter !== number) return null;
    return {label:field[0],end:fiscal.end,months:3,fiscal};
  }
  if (year[2] === '财年' && (!fiscal || fiscal.quarter !== 4 || fiscal.year !== year[1])) return null;
  return {label:field[0],year:year[1],end:year[2] === '财年' ? fiscal.end : year[1] + '-12-31',months:12,
    fiscal:year[2] === '财年' ? fiscal : null};
}

export function lookupQuarterPDF(tables, context, question) {
  const matches = [];
  for (const table of tables) {
    const names = [table.issuerName, context.coverIssuer === table.issuer ? context.coverName : ''];
    const ask = request(question,context.fiscal,names);
    if (!ask) continue;
    if ((ask.fiscal || !table.unit) && (!context.coverIssuer || context.coverIssuer !== table.issuer)) continue;
    const i = table.periods.findIndex(p => p.months === ask.months && p.end === ask.end);
    if (i < 0) continue;
    const decl = context.currency;
    const currency = table.unit?.currency || decl?.currency;
    if (!currency) continue;
    const unit = table.unit?.unit || (table.generic === 'millions' ? '百万' : '千') + (currency === 'CAD' ? '加元' : '美元');
    const end = table.periods[i].end;
    const fiscalLabel = ask.fiscal ? ask.fiscal.year + ' 财年' + (ask.months === 3 ? '第'+numberNames[ask.fiscal.quarter-1]+'季度' : '') + '，' : '';
    const period = fiscalLabel +
      '截至 ' + end + ' 的' + (ask.months === 3 ? '三个月' : '十二个月');
    for (const row of table.facts.filter(f => f.label === ask.label)) {
      if (!row.values) return null;
      const refs = [{page:table.page,quote:table.header+'\n'+row.row}];
      if (!table.unit) refs.push({page:decl.page,quote:decl.quote});
      if (ask.fiscal) refs.push(...ask.fiscal.citations);
      matches.push({answer:period+'，'+ask.label+'为 '+row.values[i]+' '+unit+'（'+currency+'）。',verification:'source_table',
        fact:{period,periodEnd:end,months:ask.months,value:row.values[i],metric:row.label,columnIndex:i,unit,currency},citations:refs});
    }
  }
  return matches.length === 1 ? matches[0] : null;
}
