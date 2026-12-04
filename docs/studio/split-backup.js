'use strict';
const SplitBackup = (() => {
  const format='splitagent-device-ledger', limitMiB=64, limit=limitMiB*1024*1024;
  const fail=hint=>{throw Error(hint);};
  const requireValue=(ok,hint)=>{if(!ok)fail(hint);};
  const plain=o=>o!==null && typeof o==='object' && Object.getPrototypeOf(o)===Object.prototype;
  const number=(v,min=0)=>Number.isSafeInteger(v) && v>=min && v<Number.MAX_SAFE_INTEGER;
  const text=(v,max)=>typeof v==='string' && v.length<=max;
  const identifier=v=>text(v,128) && /^[A-Za-z0-9_.:-]+$/.test(v);
  const timestamp=v=>text(v,32) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && day(v.slice(0,10)) && Number.isFinite(Date.parse(v));
  const day=v=>text(v,10) && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10)===v;
  const currency=v=>SplitTools.currencies.includes(v);
  function fields(value,allowed) {
    return plain(value) && Object.keys(value).every(key=>allowed.includes(key));
  }
  function people(ids,known) {
    return Array.isArray(ids) && ids.length<=known.size && new Set(ids).size===ids.length && ids.every(id=>known.has(id));
  }
  function items(rows,known) {
    return Array.isArray(rows) && rows.length<=200 && rows.every(row=>
      fields(row,['description','amount','people']) && text(row.description,200) && text(row.amount,64) && people(row.people,known));
  }
  function receipt(r) {
    return fields(r,['source','amount','currency','image']) && text(r.source,600) &&
      (r.amount===null || text(r.amount,64)) && (r.currency===null || r.currency==='' || currency(r.currency)) &&
      (r.image===undefined || r.image==='' || (text(r.image,100000) && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(r.image)));
  }
  function expense(row,known,posted,version) {
    const allowed=['description','amount','currency','payer','people','split_mode','split_values','items','fx','receipt'];
    const mode=SplitTools.modeOf(row);
    if(posted && version>=3)allowed.push('statusHistory');
    if(version>=4)allowed.push('expense_date');
    requireValue(fields(row,posted?allowed.concat(['id','created','version']):allowed) &&
      text(row.description,200) && text(row.amount,64) && (currency(row.currency) || (!posted && row.currency==='')) &&
      (known.has(row.payer) || (!posted && row.payer===null)) && people(row.people,known) &&
      typeof mode==='string' && (Object.hasOwn(SplitTools.labels,mode) || (!posted && mode==='')), '账单或草稿字段无效，或引用了未知成员。');
    if (row.expense_date!==undefined)requireValue(SplitTools.validExpenseDate(row.expense_date),'消费日期无效。');
    if (row.split_values!==undefined) {
      requireValue(plain(row.split_values) && Object.entries(row.split_values).every(([key,v])=>
        String(Number(key))===key && known.has(Number(key)) && row.people.includes(Number(key)) && text(v,64)), '分摊份额的类型或成员无效。');
    }
    if (row.items!==undefined) requireValue(items(row.items,known),'小票明细格式或成员无效。');
    if (row.receipt!==undefined) requireValue(receipt(row.receipt),'小票凭证格式无效，或图片不是支持的 JPEG 缩略图。');
    if (row.fx!==undefined) {
      const fx=row.fx;
      requireValue(fields(fx,['currency','rate','source','date']) && currency(fx.currency) && text(fx.rate,64) &&
        ['manual','frankfurter'].includes(fx.source) && (fx.date==null || day(fx.date)), '汇率字段或报价日期无效。');
    }
  }
  function savedDraft(record,known,entryVersions,version) {
    requireValue(fields(record,['version','draft']) && number(record.version),'已保存草稿的版本无效。');
    const d=record.draft;
    if(d===null) return;
    requireValue(record.version>0 && fields(d,['id','text','data','note','trace','dirty','blocked','original','entryVersion','parkedItems','parkedFromScan']) &&
      identifier(d.id) && text(d.text,1600) && text(d.note,1600) && Array.isArray(d.trace) &&
      d.trace.length<=100 && d.trace.every(s=>text(s,2400)) &&
      ['dirty','blocked','parkedFromScan'].every(key=>d[key]===undefined || typeof d[key]==='boolean'),'草稿内容不完整或格式无效。');
    requireValue(plain(d.data),'草稿费用格式无效。');
    expense(d.data,known,false,version);
    if(d.parkedItems!==undefined) requireValue(items(d.parkedItems,known),'草稿保留的小票明细无效。');
    if(d.entryVersion!==undefined || d.original!==undefined) {
      requireValue(number(d.entryVersion,1) && entryVersions.has(d.id) && d.entryVersion<=entryVersions.get(d.id) &&
        fields(d.original,['payer','people']) && known.has(d.original.payer) && people(d.original.people,known),'正在编辑的草稿与原账单不匹配。');
    }
  }
  function inspect(value) {
    const hasPayments=[2,3,4].includes(value?.version);
    const allowed=['format','version','exportedAt','members','entries','saved'];
    requireValue(fields(value,hasPayments?allowed.concat('repayments'):allowed) && value.format===format &&
      (value.version===1 || hasPayments),'请选择 SplitAgent 导出的 v1 至 v4 账本备份。');
    requireValue(timestamp(value.exportedAt) && Array.isArray(value.members) && value.members.length<=500 &&
      Array.isArray(value.entries) && value.entries.length<=10000,'备份日期或记录数无效，最多支持 500 位成员和 10,000 笔账。');
    const known=new Set(), names=new Set(), versions=new Map();
    for(const m of value.members) {
      requireValue(fields(m,['id','name','active','version']) && number(m.id,1) && !known.has(m.id) &&
        typeof m.name==='string' && m.name.trim()!=='' && [...m.name].length<=32 && !/\p{C}/u.test(m.name) &&
        typeof m.active==='boolean' && number(m.version,1),'成员姓名、编号或版本无效，或存在重复编号。');
      const key=m.name.normalize('NFKC').trim().toLowerCase();
      requireValue(!names.has(key),'备份中存在重复的成员称呼。');names.add(key);known.add(m.id);
    }
    for(const e of value.entries) {
      requireValue(plain(e) && identifier(e.id) && !versions.has(e.id) && (e.version===undefined || number(e.version,1)) &&
        (e.created===undefined || timestamp(e.created)), '账单编号重复，或账单日期、版本无效。');
      versions.set(e.id,e.version??1);
      expense(e,known,true,value.version);
      if(e.statusHistory!==undefined) {
        requireValue(Array.isArray(e.statusHistory) && e.statusHistory.length>0,'费用状态记录无效。');
        let version=1;
        for(const [i,event] of e.statusHistory.entries()) {
          requireValue(fields(event,['action','at','version']) && event.action===(i%2?'restore':'void') &&
            timestamp(event.at) && number(event.version,2) && event.version>version && event.version<=e.version,'费用作废或恢复顺序、日期或版本无效。');
          version=event.version;
        }
        if(SplitTools.isVoided(e))requireValue(e.statusHistory.at(-1).version===e.version && SplitTools.quote(e,value.members),'已作废的原费用或版本无法核对。');
      }
    }
    savedDraft(value.saved,known,versions,value.version);
    const payments=hasPayments?value.repayments:[];
    requireValue(Array.isArray(payments) && payments.length<=10000,'还款记录格式或数量无效。');
    const ids=new Set();
    let gross=0;
    for(const p of payments) {
      requireValue(fields(p,['id','from','to','currency','cents','created','voidedAt']) && identifier(p.id) && !ids.has(p.id) &&
        p.from!==p.to && known.has(p.from) && known.has(p.to) && currency(p.currency) && number(p.cents,1) && timestamp(p.created) &&
        (p.voidedAt===undefined || timestamp(p.voidedAt)),'还款的编号、成员、金额或登记时间无效。');
      ids.add(p.id);gross+=p.cents;
      requireValue(Number.isSafeInteger(gross),'还款金额超出可核对范围。');
    }
    let counted=0;
    const totals=[];
    for(const unit of SplitTools.currencies) {
      const {entries,total,balances,transfers,payments:active}=SplitTools.summarize(value.entries,value.members,unit,payments);
      if(!entries.length && !active.length) continue;
      counted+=entries.length;
      const net=Object.values(balances);
      requireValue(Number.isSafeInteger(total) && net.every(Number.isSafeInteger) && net.reduce((a,b)=>a+b,0)===0 &&
        net.reduce((sum,n)=>sum+Math.max(n,0),0)===transfers.reduce((sum,t)=>sum+t.cents,0),'组内余额无法对平。');
      totals.push(unit+' '+SplitTools.major(total));
    }
    const voided=value.entries.filter(SplitTools.isVoided).length;
    requireValue(counted+voided===value.entries.length,'账单分摊金额、汇率或成员无法对平。');
    return {members:value.members.length, inactive:value.members.filter(m=>!m.active).length, entries:counted,voided,
      repayments:payments.length, draft:Boolean(value.saved.draft), totals};
  }
  function pictures(backup) {
    let bytes=backup.saved.draft?.data.receipt?.image?.length||0, count=bytes?1:0;
    for(const entry of backup.entries)if(entry.receipt?.image) {
      bytes+=entry.receipt.image.length;count++;
    }
    return {bytes,count};
  }
  function withoutPictures(backup) {
    function strip(row) {
      if(!row.receipt?.image)return row;
      const receipt={...row.receipt};delete receipt.image;
      return {...row,receipt};
    }
    const draft=backup.saved.draft;
    return {...backup,entries:backup.entries.map(strip),
      saved:draft?{...backup.saved,draft:{...draft,data:strip(draft.data)}}:backup.saved};
  }
  return {format,limit,limitMiB,inspect,pictures,withoutPictures};
})();
