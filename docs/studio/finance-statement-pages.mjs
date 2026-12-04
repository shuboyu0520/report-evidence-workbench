import {positionedRows,rowText} from './financial-annual.mjs';

const title=/^(?:(?:consolidated|group) )?(?:income statements?|profit (?:and|or) loss accounts?|statements? of (?:profit (?:and|or) loss|income|earnings|operations|comprehensive income))$/i;
const invalid=/\b(?:parent (?:company|entity|only)|pro forma|adjusted|illustrative|standalone|segment results|condensed interim|three months|six months|nine months|quarter ended)\b/i;
const names=[
  ['营业收入',/^(?:总?营收|营业(?:总)?收入|revenues?)$/i,/^(?:(?:net|total(?: operating)?|operating) )?revenues?(?: \(excluding finance income\))?$/i],
  ['净利润',/^(?:净利(?:润)?|净收益|net income)$/i,/^(?:net (?:income|earnings)(?: \(loss\))?|profit(?: after (?:income )?tax)? for the (?:year|period)|profit after (?:income )?tax)$/i],
  ['营业利润',/^(?:营业利润|经营利润|operating profit)$/i,/^(?:operating (?:income|profit)|income from operations)$/i],
  ['毛利润',/^(?:毛利(?:润)?|gross profit)$/i,/^gross profit$/i],
];

function indexRows(rows,page) {
  const lines=rows.map(rowText);
  let heading='', at=-1;
  for (let i=0;i<Math.min(16,rows.length);i++) {
    const both=lines[i]+' '+(lines[i+1]||'');
    if (title.test(lines[i])) {heading=lines[i];at=i;break;}
    if (title.test(both)) {heading=both;at=i+1;break;}
  }
  if (at<0) return null;
  const yearRow=rows.findIndex((r,i)=>i>at && i<=at+10 && r.filter(c=>/^20\d\d$/.test(c.text)).length>=2);
  if (yearRow<0) return null;
  const front=lines.slice(Math.max(0,at-2),yearRow+4).join(' ');
  const explicitSection=/^consolidated financial statements$/i.test(lines[at-1] || '');
  if (invalid.test(front) || (!/^(?:consolidated|group) /i.test(heading) && !explicitSection && !/\b\w+ group\b|\bconsolidated entity\b/i.test(front))) return null;
  const dates=rows[yearRow].filter(c=>/^20\d\d$/.test(c.text));
  const years=dates.map(c=>c.text);
  if (years.length>4 || new Set(years).size!==years.length) return null;
  const boundary=dates[0].x-(dates[1].x-dates[0].x)/2;
  const findings=[];
  for (let i=yearRow+1;i<Math.min(rows.length,yearRow+100);i++) {
    if (/^(?:see (?:accompanying|the accompanying)|the above consolidated|notes to the consolidated|reconciliation|adjusted profit)/i.test(lines[i])) break;
    const r=rows[i],label=rowText(r.filter(c=>c.x<boundary && !/^\d[\d., ()a-z]*$/i.test(c.text)));
    const field=names.find(([, ,match])=>match.test(label));
    if (!field || !r.some(c=>c.x>=boundary && /[0-9]/.test(c.text))) continue;
    if (!findings.some(f=>f.metric===field[0] && f.line===lines[i])) findings.push({metric:field[0],line:lines[i]});
  }
  if (!findings.length) return null;
  const units=lines.slice(yearRow+1,yearRow+4).filter(line=>/^(?:notes?\s+)?(?:(?:[$£€]|US\$|HK\$|AUD|RMB|CNY|CAD|HKD|USD|MILLION|THOUSAND|(?:5[23])\s*WEEKS)\S*\s*)+$/i.test(line));
  const weeks=rows.slice(yearRow+1,yearRow+4).find(row=>row.filter(c=>/^(52|53)\s*weeks$/i.test(c.text)).length===years.length);
  return {page,years,findings,header:[...(explicitSection?[lines[at-1]]:[]),heading,...lines.slice(at+1,yearRow+1),...units].join('\n'),
    weekLengths:weeks?.filter(c=>/^(52|53)\s*weeks$/i.test(c.text)).map(c=>parseInt(c.text,10))};
}

// Facing pages sometimes include a third, clickable navigation rail; the geometric midpoint
// can bisect the actual statement. Use one aligned title and its own year columns on each spread.
function spreadTables(items,page,width) {
  const boxes=[];
  const horizontal=items.filter(c=>c.str?.trim() && c.transform?.length>=6 && c.dir!=='ttb' && c.width>0 &&
    Math.abs(c.transform[1])<.01 && Math.abs(c.transform[2])<.01);
  const candidates=horizontal.filter(c=>title.test(c.str.trim()));
  if (candidates.length>12) return [];
  for (const candidate of candidates) {
    const left=candidate.transform[4],top=candidate.transform[5], half=width/2;
    if (boxes.some(box=>Math.abs(box.left-left)<3 && Math.abs(box.top-top)<3)) continue;
    const window=horizontal.filter(c=>c.transform[4]>=left-Math.max(12,half*.09) && c.transform[4]<left+half && c.transform[5]<=top+75);
    const rows=positionedRows(window);
    const header=rows.find(row=>row[0].y<top && row[0].y>top-115 &&
      row.filter(c=>c.x>left+half*.22 && /^20\d\d$/.test(c.text)).length>=2);
    if (!header) continue;
    const dates=header.filter(c=>c.x>left+half*.22 && /^20\d\d$/.test(c.text));
    if (dates.length>4 || new Set(dates.map(c=>c.text)).size!==dates.length) continue;
    const gap=dates.at(-1).x-dates.at(-2).x;
    if (gap<25 || gap>half*.48) continue;
    const right=dates.at(-1).x+gap/2;
    const isolated=window.filter(c=>c.transform[4]+c.width/2<right);
    const result=indexRows(positionedRows(isolated),page);
    if (result) boxes.push({left,top,result});
  }
  return boxes;
}

// Index only likely primary statement pages. A matched row is a reading aid, never a confirmed cell.
export function indexStatementPassages(items,page,view) {
  if (items.length>12000 || !items.some(c=>typeof c.str==='string' && (title.test(c.str.trim()) || /^(?:income|consolidated statements?|statements?)$/i.test(c.str.trim())))) return null;
  if (Array.isArray(view) && view[2]-view[0]>1.15*(view[3]-view[1])) {
    const tables=spreadTables(items,page,view[2]-view[0]);
    if (tables.length) return tables.length===1?tables[0].result:null;
    // A single wide table can run across the physical midpoint. Require a continuous
    // dated year header and no independently labelled content on the opposite side.
    const rows=positionedRows(items),mid=(view[2]+view[0])/2;
    const ownYearHeader=rows.some(row=>row.some(c=>c.x<mid && /\b(?:year|weeks?) ended\b/i.test(c.text)) &&
      row.filter(c=>c.x>mid && /^20\d\d$/.test(c.text)).length>=2);
    const otherSection=rows.some(row=>row.some(c=>c.x>mid && /[a-z]{2}/i.test(c.text) &&
      !/^(?:notes?|[$£€]?[mM]|(?:HKD|AUD|USD|CAD|RMB|CNY|HK\$|US\$)(?: million| thousand|m)?|5[23]\s*weeks)$/i.test(c.text)));
    return ownYearHeader && !otherSection ? indexRows(rows,page) : null;
  }
  return indexRows(positionedRows(items),page);
}

export function lookupStatementPassage(tables,question,comparison) {
  if (!tables?.length || /归母|每股|权益持有人|股东|少数|调整后|分部|季度|上半年|预测|环比|扣非|税前|利润率|Q[1-4]/i.test(question)) return null;
  const year=String(comparison?.year || (question.match(/20\d\d/g)?.length===1 ? question.match(/20\d\d/)[0] : ''));
  let phrase=comparison?.metric || question.split(/请(?:注明|列出|给出)|[,，；;]/)[0].replace(/^(?:请问|请查一下|请查询|查询)\s*/,'').replace(/^(?:这家公司|该公司|公司)\s*/,'')
    .replace(/(?:FY\s*)?20\d\d\s*(?:年(?:度)?|财年)?/i,'').replace(/(?:全年|合并|集团|的)/g,'').replace(/(?:是多少|为多少|多少)?[？?。!！]*$/,'').trim();
  const name=names.find(([,query])=>query.test(phrase));
  if (!name) return null;
  const found=tables.filter(t=>t.years.includes(year) && t.findings.some(f=>f.metric===name[0]));
  if (!found.length || found.length>3) return null;
  const unequal=found.some(t=>new Set(t.weekLengths || []).size>1);
  const answer='已找到包含 '+year+' 年'+name[0]+'相关行的正式报表。请打开原页核对年份、币种和金额单位。'+
    (unequal?' 原表两期分别为 52 周与 53 周，比较时需说明期间长度。':'');
  return {verification:'matching_excerpt',answer,citations:found.map(t=>({page:t.page,quote:[t.header,
    ...t.findings.filter(f=>f.metric===name[0]).map(f=>f.line)].join('\n')}))};
}
