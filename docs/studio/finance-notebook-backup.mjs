// Store excerpts and their provenance. Original PDFs, images and browser session identifiers stay out of the file.
export const notebookLimit = 32 * 1024 * 1024;
const format = 'finance-evidence-notebook';
const invalid = () => {throw Error('备份内容不完整或字段格式有误，现有底稿未改动。');};
const object = value => value && typeof value==='object' && !Array.isArray(value);
function string(value,limit=1000000) {
  if (typeof value!=='string' || value.length>limit) invalid();
  return value;
}
function strings(input,keys) {
  if (!object(input)) invalid();
  return Object.fromEntries(keys.filter(k=>input[k]!=null).map(k=>[k,string(input[k])]));
}
function address(value) {
  if (!value) return '';
  const text=string(value,6000);
  let target;
  try {target=new URL(text);} catch {invalid();}
  if (target.protocol!=='https:' || target.username || target.password) invalid();
  return text;
}
function entryOf(raw) {
  const entry=strings(raw,['question','source','note','answer','status']);
  if (![entry.question,entry.source,entry.note].every(v=>v?.trim())) invalid();
  if (raw.kind!=null) {
    if (raw.kind!=='passage') invalid();
    entry.kind='passage';
  }
  if (raw.citations!=null) {
    if (!Array.isArray(raw.citations) || raw.citations.length>1000) invalid();
    entry.citations=raw.citations.map(c=>{
      if (!object(c)) invalid();
      const quote=string(c.quote);
      if (c.page!=null && (!Number.isSafeInteger(c.page) || c.page<1 || c.page>1000000)) invalid();
      return {quote,...(c.page==null ? {} : {page:c.page}),url:address(c.url)};
    });
  }
  if (raw.original!=null) {
    const o=raw.original;
    if (!object(o) || !/^[0-9a-f]{64}$/.test(o.sha256) || !['pdf','txt'].includes(o.kind) ||
        !Number.isSafeInteger(o.size) || o.size<1 || !entry.note.endsWith('原件 SHA-256：'+o.sha256)) invalid();
    entry.original={sha256:o.sha256,size:o.size,kind:o.kind};
  }
  if (raw.lead!=null) {
    if (!object(raw.lead)) invalid();
    entry.lead={title:string(raw.lead.title,2000),url:address(raw.lead.url)};
  }
  if (raw.fact!=null) entry.fact=strings(raw.fact,['period','unit','currency','value','metric']);
  if (raw.calculation!=null) entry.calculation=strings(raw.calculation,['period','periodEnd','unit','currency','metric','operating','purchases','value','formula']);
  if (raw.comparison!=null) {
    const c=raw.comparison;
    entry.comparison={...strings(c,['metric','unit','currency','delta','formula','reason']),
      base:strings(c.base,['period','periodEnd','value']),current:strings(c.current,['period','periodEnd','value']),
      percent:c.percent==null ? null : string(c.percent)};
  }
  if (raw.review!=null) {
    const r=raw.review;
    if (raw.kind!=='passage' || !object(r) || !['已对照原文','仍缺依据'].includes(r.outcome) ||
        !Number.isSafeInteger(r.revision) || r.revision<1 || !Number.isFinite(Date.parse(r.updatedAt)) ||
        !string(r.comment,600).trim()) invalid();
    entry.review={outcome:r.outcome,comment:r.comment,revision:r.revision,updatedAt:new Date(r.updatedAt).toISOString()};
  }
  return entry;
}
function checkedList(entries) {
  if (!Array.isArray(entries) || entries.length===0 || entries.length>10000) throw Error('每份底稿备份支持 1 至 10,000 条摘录。可以按资料分别导出。');
  return entries.map(entryOf);
}
export function notebookBackup(entries) {
  const blob=new Blob([JSON.stringify({format,version:1,entries:checkedList(entries)})],{type:'application/json'});
  if (blob.size>notebookLimit) throw Error('这份备份超过 32 MiB，请按资料分别导出。');
  return blob;
}
export async function readNotebookBackup(file) {
  if (!file.size || file.size>notebookLimit) throw Error('请选择 32 MiB 以内的财报底稿 JSON 备份。');
  let data;
  try {data=JSON.parse(await file.text());} catch {invalid();}
  if (data?.format!==format || data.version!==1) throw Error('请选择「财报核对底稿」导出的 JSON 备份。');
  return checkedList(data.entries);
}
export function newNotebookEntries(existing,incoming) {
  const exact=new Set(existing.map(e=>e.note));
  const added=[];
  for (const entry of incoming) {
    // A legacy excerpt without a fingerprint cannot establish which private file it came from.
    if (exact.has(entry.note)) continue;
    exact.add(entry.note);
    added.push({...entry,imported:true});
  }
  return added;
}
