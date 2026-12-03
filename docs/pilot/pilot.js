'use strict';
const el = id => document.getElementById(id);
const storageKey = 'expense-report-pilot-v2';
const sources = {
  A: {period: '截至 2025 年 1 月 31 日的财季', url: 'https://investor.salesforce.com/files/doc_financials/2025/q4/CRM-Q4-FY25-Earnings-Press-Release-w-financials.pdf'},
  B: {period: '截至 2026 年 10 月 31 日的财季', url: 'https://s205.q4cdn.com/626266368/files/content_files/CRM-Q3-FY27-Earnings-Press-Release-w-financials.pdf'}
};
const splitEntry = 'https://shuboyu0520.github.io/report-evidence-workbench/splitagent.html';
const financeEntry = 'https://shuboyu0520.github.io/report-evidence-workbench/evidence-review.html';
const defaultSplitTasks = [
  {id:'S4', title:'从小票建立草稿', text:'将提供的 PNG 保存到设备，再用小票图片建立草稿。对照票面，看一下品名、原价和实付是否一致。请先停留在可核对的草稿。', material:'pilot-receipt.png'},
  {id:'S5', title:'按最终收据分账', text:'收银员随后告知，主食实收 84 元，最终实付 126 元，其他品项价格照旧。1 号垫付，主食三人都吃，饮料只有 1、2 号喝，甜点只有 3 号吃。请修正并确认这笔人民币账单，然后展开刚入账的这笔明细，供另一位成员核对。'},
  {id:'S6', title:'让另一位成员独立核对', text:'请扮演 3 号的第二位成员看刚才那一笔账单的展开明细。异地时可以共享屏幕，或只给对方看这笔明细的截图。请第二位说出自己要给谁、给多少、哪几项费用算在自己身上。组织者先听，不提示。'}
];
const sequences = {
  '1': [['manual','A'],['product','B']], '2': [['product','B'],['manual','A']],
  '3': [['manual','B'],['product','A']], '4': [['product','A'],['manual','B']]
};
const answerFields = ['outcome','answer','note'];
let state = null;
let clockStart = null;
let elapsedMs = 0;
let exported = false;
function tasks() {
  if (state.track === 'split') return defaultSplitTasks;
  return sequences[state.sequence].map(([method, paper]) => {
    const tool = method === 'manual' ? '平时使用的方法' : '财报工作台';
    return {id:method === 'manual' ? 'F3_manual' : 'F3_product', method, paper, title:tool+' · 公告 '+paper,
      material:sources[paper].url, text:'请使用'+tool+'，找到 Salesforce '+sources[paper].period+'的合并总收入。提交精确到百万美元的金额、期间、币种、单位和可返回的原表行/列位置。'+
        '两种方法都可以用英文关键词 Total revenues。'+(method === 'product' ? '在工作台添加对应公告 PDF 并提问。公开版对这两份季度公告提供相关原文和页码。可以从引用打开原始 PDF，在对应表格里核对金额和列名。记录工作台给了什么依据。若工作台未定位相关页、或仍无法核对，请选「尝试未完成」并写下卡点；产品打不开可以跳过。' : '从准备好的公告 PDF 开始。请记录实际使用的工具与步骤，保留定位原表的依据。')};
  });
}
function currentMs() { return elapsedMs + (clockStart === null ? 0 : Date.now()-clockStart); }
function tick() { el('timer').textContent = Math.floor(currentMs()/1000)+' 秒'; }
function save() {
  if (!state) return;
  state.elapsed_ms = currentMs();
  try { localStorage.setItem(storageKey, JSON.stringify(state)); }
  catch { el('message').textContent = '浏览器存储不可用。请在关闭页面前导出记录。'; }
}
function pause() { elapsedMs=currentMs(); clockStart=null; save(); tick(); }
function prepare() {
  const split = el('track').value === 'split';
  el('group-label').hidden = !split; el('peer-label').hidden = !split;
  el('group').required = split; el('peer').required = split; el('sequence-label').hidden = split;
  el('finance-files').hidden = split;
  el('split-people').hidden = !split;
  el('app-url').value = split ? splitEntry : financeEntry;
}
function render() {
  el('intro').hidden = !!state; el('export').hidden = !state;
  const task = state && tasks()[state.index];
  el('run').hidden = !task; el('end').hidden = !state || !!task;
  el('next-round').hidden = !state || !exported;
  if (!task) return;
  el('title').textContent = task.title;
  const actor = task.id === 'S6' ? state.peer : state.participant;
  el('context').textContent = '第 '+(state.index+1)+' / '+tasks().length+' 项 · 操作人 '+actor;
  el('instruction').textContent = task.text;
  el('application').hidden = task.method === 'manual' || task.id === 'S6';
  el('application').href = state.app_url;
  el('material').hidden = !task.material;
  if (task.material) {
    el('material').href = task.material;
    el('material').textContent = state.track === 'split' ? '下载试用小票 PNG' : '打开原始公告 '+task.paper;
    if (state.track === 'split') el('material').download='pilot-receipt.png';
    else el('material').removeAttribute('download');
  }
  for (const key of answerFields) el(key).value = state.draft[key] || '';
  el('fields').disabled = !state.answering; el('start').disabled = clockStart !== null;
  el('start').textContent = state.attempted ? '继续计时' : '开始计时';
  el('pause').disabled = clockStart === null; el('stop').disabled = state.answering;
  tick();
}
el('track').onchange=prepare;
el('setup').onsubmit=event=>{
  event.preventDefault();
  const split=el('track').value==='split';
  if (split && el('peer').value===el('person').value) {el('message').textContent='第二位成员需要使用独立编号。';return;}
  const app = new URL(el('app-url').value);
  if (!['http:','https:'].includes(app.protocol)) {el('message').textContent='产品入口应为 HTTP 或 HTTPS 地址。';return;}
  state={schema_version:2,study_version:'2026-12-04-pilot',round_id:crypto.randomUUID(),participant:el('person').value,
    participant_kind:el('kind').value,consented:el('consent').checked,product_version:el('version').value.trim(),
    track:el('track').value,sequence:split?null:el('sequence').value,app_url:app.href,group:split?el('group').value:null,
    peer:split?el('peer').value:null,started_at:new Date().toISOString(),index:0,answering:false,attempted:false,draft:{},records:[]};
  elapsedMs=0;clockStart=null;exported=false;el('message').textContent='';save();render();
};
el('start').onclick=()=>{exported=false;state.answering=false;state.attempted=true;clockStart=Date.now();save();render();};
el('pause').onclick=()=>{pause();render();};
el('stop').onclick=()=>{pause();state.answering=true;save();render();};
for (const key of answerFields) el(key).oninput=()=>{state.draft[key]=el(key).value;exported=false;el('next-round').hidden=true;save();};
el('result').onsubmit=event=>{
  event.preventDefault();
  const task=tasks()[state.index]; const outcome=el('outcome').value;
  if (!state.attempted && outcome!=='skipped') {el('message').textContent='此题未计时，请选跳过；已开始过的任务才可计作完成。';return;}
  state.records.push({task_id:task.id,actor:task.id==='S6'?state.peer:state.participant,method:task.method||'product',
    paper:task.paper||null,position:state.index+1,self_report:outcome,answer:el('answer').value,
    verified_success:null,observer_note:'',participant_note:el('note').value,
    elapsed_seconds:state.attempted ? Math.round(elapsedMs/1000):null,recorded_at:new Date().toISOString()});
  state.index++;state.attempted=false;state.answering=false;state.draft={};elapsedMs=0;clockStart=null;exported=false;
  el('message').textContent='本题已保存。';save();render();
};
el('export').onclick=()=>{
  pause();const result={...state,complete:state.index===tasks().length,exported_at:new Date().toISOString()};
  const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='study-'+state.participant+'-'+state.round_id+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);exported=true;render();
};
el('next-round').onclick=()=>{
  if (!exported || !window.confirm('确认已留存刚导出的文件？继续将清除本轮在此浏览器的暂存。')) return;
  localStorage.removeItem(storageKey);state=null;elapsedMs=0;clockStart=null;exported=false;
  el('setup').reset();prepare();el('message').textContent='可以开始下一轮。';render();
};
prepare();
try {const previous=localStorage.getItem(storageKey);if(previous){state=JSON.parse(previous);elapsedMs=state.elapsed_ms||0;}}
catch {el('message').textContent='未能恢复本机记录。';}
render();setInterval(()=>{if(clockStart!==null){tick();save();}},1000);
window.addEventListener('beforeunload',save);
