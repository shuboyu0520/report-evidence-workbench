function element(tag,text,className) {
  const node=document.createElement(tag);
  if (text) node.textContent=text;
  if (className) node.className=className;
  return node;
}

function sourceLink(address,label) {
  if (!address) return null;
  let url;
  try {url=new URL(address);} catch {return null;}
  if (url.protocol!=='https:' || url.username || url.password) return null;
  const link=element('a',label);
  link.href=url.href;
  link.target='_blank';
  link.rel='noopener noreferrer';
  return link;
}

function noteSection(entry) {
  const section=element('section');
  section.append(element('h2',entry.question),element('p',[entry.source,entry.status,entry.imported?'从备份导入':''].filter(Boolean).join(' · '),'paper-meta'));
  if (!Array.isArray(entry.citations)) {
    section.append(element('p',entry.note,'paper-body'));
    return section;
  }
  if (entry.answer) section.append(element('p',entry.answer,'paper-answer'));
  if (entry.fact?.period) {
    section.append(element('p',[entry.fact.period,entry.fact.unit,entry.fact.currency].filter(Boolean).join(' · '),'paper-meta'));
  }
  for (const citation of entry.citations) {
    const reference = element('div',null,'paper-reference');
    const label=citation.page ? '原文第 '+citation.page+' 页' : '原文引用';
    reference.append(sourceLink(citation.url,label+' ↗') || element('strong',label),element('blockquote',citation.quote));
    section.append(reference);
  }
  if (entry.lead) {
    const link=sourceLink(entry.lead.url,entry.lead.title);
    if (link) {
      const line=element('p','选题公告 · ','paper-meta');
      line.append(link);section.append(line);
    }
  }
  if (entry.original?.sha256) section.append(element('p','原件 SHA-256  '+entry.original.sha256,'paper-hash'));
  if (entry.review) section.append(element('strong','人工复核 · '+entry.review.outcome),element('p',entry.review.comment,'paper-body'),
    element('p',entry.review.updatedAt,'paper-meta'));
  return section;
}

const stylesheet = [
  '.proof-preview{width:min(900px,96vw);max-width:98vw;max-height:93dvh;padding:0;border:0;background:#e9eff2;color:#203744;border-radius:10px}',
  '.proof-preview::backdrop{background:#172a3699}.proof-preview>header{position:sticky;top:0;background:#fff;padding:10px 16px;border-bottom:1px solid #bccad2;display:flex;align-items:center;gap:10px;z-index:1}',
  '.proof-preview>header strong{margin-right:auto}.proof-preview button{font:inherit;padding:7px 11px;cursor:pointer;min-height:40px}.proof-preview .evidence-paper{margin:12px auto;max-width:760px;padding:clamp(16px,4vw,45px)}',
  '.evidence-paper{background:white;color:#192b34;font:15px/1.55 system-ui,sans-serif;overflow-wrap:anywhere;word-break:normal;text-align:left}',
  '.evidence-paper h1{font-size:1.7em;margin:0;color:#142f43}.evidence-paper h2{font-size:1.13em;line-height:1.4;margin:0;break-after:avoid}',
  '.evidence-paper section{border-top:1px solid #bbcbd4;margin-top:16px;padding-top:12px}.evidence-paper p{margin:5px 0}',
  '.evidence-paper .paper-body,.evidence-paper .paper-answer,.evidence-paper blockquote{white-space:pre-wrap}',
  '.evidence-paper .paper-meta,.evidence-paper .paper-hash{font-size:.85em;color:#415968}.evidence-paper .paper-hash{font-family:monospace;word-break:break-all}',
  '.paper-reference{margin:8px 0}.paper-reference strong,.paper-reference>a{font-size:.85em;break-after:avoid}.evidence-paper blockquote{margin:3px 0 0;padding:4px 10px;border-left:2px solid #95adba}',
  '.evidence-paper a{color:#215474;text-decoration:underline}.paper-answer{font-weight:600}',
  '@page{size:auto;margin:16mm}@media print{body[data-print-notebook]>*:not(.evidence-paper){display:none!important}body[data-print-notebook]{margin:0!important;background:white!important;display:block!important;overflow:visible!important}.evidence-paper{width:auto!important;max-width:none!important;margin:0!important;padding:0!important;font-size:10.5pt}.evidence-paper section{break-inside:auto}.evidence-paper p,.evidence-paper blockquote{orphans:2;widows:2}}',
].join('\n');

export function previewNotebook(entries) {
  if (document.querySelector('dialog.proof-preview[open]')) return;
  const dialog=element('dialog',null,'proof-preview');
  dialog.setAttribute('aria-label','打印核对底稿');
  const style=element('style',stylesheet);
  const bar=element('header');
  const print=element('button','打印 / 另存 PDF'), close=element('button','返回底稿');
  print.type=close.type='button';
  bar.append(element('strong','打印预览'),close,print);
  const paper=element('article',null,'evidence-paper');
  paper.append(element('h1','财报核对底稿'));
  const sources=new Set(entries.map(entry=>entry.original?.sha256 || entry.source));
  paper.append(element('p',sources.size+' 份资料 · '+entries.length+' 条摘录','paper-meta'));
  entries.forEach(entry=>paper.append(noteSection(entry)));
  dialog.append(bar,paper);
  document.head.append(style);
  document.body.append(dialog);
  function beforePrint() {
    if (!dialog.open) return;
    document.body.dataset.printNotebook='';
    document.body.append(paper);
  }
  function afterPrint() {
    delete document.body.dataset.printNotebook;
    if (dialog.open) dialog.append(paper);
  }
  window.addEventListener('beforeprint',beforePrint);
  window.addEventListener('afterprint',afterPrint);
  print.onclick=()=>window.print();
  close.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
    window.removeEventListener('beforeprint',beforePrint);
    window.removeEventListener('afterprint',afterPrint);
    delete document.body.dataset.printNotebook;
    paper.remove();style.remove();dialog.remove();
  },{once:true});
  dialog.showModal();
}
