'use strict';
const SplitDevice = (() => {
  const connections=new Map();
  async function db(bookId) {
    bookId??=(await SplitActivities.enter()).id;
    if (!connections.has(bookId)) connections.set(bookId,new Promise((resolve,reject)=>{
      // Older clients replace entire expenses and would lose their dates or status history.
      const req=indexedDB.open(bookId===SplitActivities.main?'split-studio-v1':'split-studio-book-'+bookId,5);
      req.onupgradeneeded=event=>{
        const db=req.result;
        if (!db.objectStoreNames.contains('entries')) db.createObjectStore('entries',{keyPath:'id'});
        if(!db.objectStoreNames.contains('repayments'))db.createObjectStore('repayments',{keyPath:'id'});
        if(event.oldVersion>=2)return;
        const members=db.createObjectStore('members',{keyPath:'id',autoIncrement:true});
        // Version 1 entries used the original roster IDs. Keep them when upgrading.
        if (event.oldVersion === 1) for (const member of SplitTools.members) {
          members.add({...member,active:true,version:1});
        }
        db.createObjectStore('drafts');
      };
      req.onsuccess=()=>{
        req.result.onversionchange=()=>{req.result.close();connections.delete(bookId);};
        resolve(req.result);
      };
      req.onerror=()=>{connections.delete(bookId);reject(req.error);};
      req.onblocked=()=>window.dispatchEvent(new Event('split-storage-blocked'));
    }));
    return connections.get(bookId);
  }
  const result=SplitActivities.request;
  async function transact(stores,mode,work,bookId) {
    return SplitActivities.transact(await db(bookId),stores,mode,work);
  }
  function list(store) {
    return transact([store],'readonly',s=>result(s(store).getAll()));
  }
  function normalize(name) {
    return name.normalize('NFKC').trim();
  }
  async function saveMember(person,changes) {
    return transact(['members'],'readwrite',async s=>{
      const table=s('members'), rows=await result(table.getAll());
      const current=person && rows.find(m=>m.id===person.id);
      if (person && current?.version!==person.version) throw Error('成员资料已更新，请重新操作。');
      const text=changes.name ?? current?.name ?? '', name=normalize(text);
      if (!name || [...name].length>32 || /\p{C}/u.test(text)) throw Error('姓名须为 1 至 32 个可见字符。');
      if (rows.some(m=>m.id!==current?.id && normalize(m.name).toLowerCase()===name.toLowerCase())) throw Error('账本里已有同名成员，请使用其他称呼或恢复已有成员。');
      const member={...(current||{}),name,active:changes.active ?? current?.active ?? true,version:(current?.version||0)+1};
      if(current && current.name===member.name && current.active===member.active)return current;
      member.id=await result(table.put(member));return member;
    });
  }
  function signature(d) {
    const people=[...d.people].sort((a,b)=>a-b), mode=SplitTools.modeOf(d);
    return JSON.stringify([d.description,d.amount,d.currency,d.payer,mode,people,
      mode==='items'?d.items.map(item=>[item.description.trim(),SplitTools.lineCents(item.amount),[...item.people].sort((a,b)=>a-b)]):
        mode==='equal'?[]:people.map(id=>Number(d.split_values[id])),
      d.fx?[d.fx.currency,d.fx.rate,d.fx.source,d.fx.date||null]:null,
      d.receipt?[d.receipt.source,d.receipt.amount,d.receipt.currency,d.receipt.image||'']:null,d.expense_date??null]);
  }
  function eligibility(d,people,original) {
    const active=new Set(people.filter(m=>m.active!==false).map(m=>m.id));
    if (d.payer && !active.has(d.payer) && original?.payer!==d.payer) return '所选付款人已移出，请改选在组成员。';
    if (d.people.some(id=>!active.has(id) && !original?.people.includes(id))) return '分摊名单中有已移出的成员，请取消勾选后重试。';
    return '';
  }
  async function saveEntry(id,data,version=null) {
    return transact(['members','entries'],'readwrite',async s=>{
      const table=s('entries');
      const [current,roster]=await Promise.all([result(table.get(id)),result(s('members').getAll())]);
      if(current && SplitTools.isVoided(current))throw Error('这笔费用已作废。请从已作废费用中查看或恢复。');
      if (version==null && current) {
        if (signature(current)!==signature(data)) throw Error('同一张草稿已经按其他内容入账。');
        return current;
      }
      if (version!=null && (!current || (current.version||1)!==version)) throw Error('账单已在其他窗口修改，请重新打开最新账单后再编辑。');
      const issue=eligibility(data,roster,current) || SplitTools.problem(data,roster);
      if (issue) throw Error(issue);
      const entry={...data,id,version:current?(current.version||1)+1:1};
      if(!current || current.created)entry.created=current?.created || new Date().toISOString();
      else delete entry.created;
      if(current?.expense_date && !Object.hasOwn(data,'expense_date'))entry.expense_date=current.expense_date;
      if(entry.expense_date==null)delete entry.expense_date;
      delete entry.statusHistory;
      if(current?.statusHistory)entry.statusHistory=current.statusHistory;
      await result(table.put(entry));return entry;
    });
  }
  const empty={version:0,draft:null};
  function getDraft() {
    return transact(['drafts'],'readonly',async s=>(await result(s('drafts').get('saved'))) || empty);
  }
  function writeDraft(version,draft) {
    return transact(['drafts'],'readwrite',async s=>{
      if(draft?.data && Object.hasOwn(draft.data,'expense_date') && !SplitTools.validExpenseDate(draft.data.expense_date))throw Error('草稿消费日期无效。');
      const table=s('drafts'), current=(await result(table.get('saved'))) || empty;
      if (current.version!==version) throw Error('已保存的草稿有新的改动，请打开最新草稿后再操作。');
      const next={version:version+1,draft};
      await result(table.put(next,'saved'));return next;
    });
  }
  const ledgerStores=['members','entries','drafts','repayments'];
  function setExpenseStatus(id,version,action) {
    return transact(['entries'],'readwrite',async s=>{
      const table=s('entries'),entry=await result(table.get(id));
      if(!entry)throw Error('找不到这笔账单。');
      if(!['void','restore'].includes(action)||!Number.isSafeInteger(version)||version<1)throw Error('费用状态请求无效。');
      const history=entry.statusHistory||[],last=history.at(-1),current=entry.version??1;
      if(last?.action===action && last.version===current && current===version+1)return entry;
      if(current!==version)throw Error('费用已在其他窗口更新，请核对最新记录。');
      if(SplitTools.isVoided(entry)===(action==='void'))throw Error('费用状态已变化，请核对最新记录。');
      const next={...entry,version:current+1,statusHistory:[...history,{action,at:new Date().toISOString(),version:current+1}]};
      await result(table.put(next));return next;
    });
  }
  function repaymentState(entries,payments,currency,members) {
    const bills=entries.filter(e=>(e.fx?.currency||e.currency)===currency).map(e=>[e.id,e.version??1]);
    const paid=payments.filter(p=>p.currency===currency).map(p=>[p.id,p.voidedAt||null]);
    const byId=(a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0;
    return JSON.stringify([bills.sort(byId),paid.sort(byId),members.map(m=>[m.id,m.version]).sort(byId)]);
  }
  function recordRepayment(id,from,to,currency,cents,expected) {
    return transact(['entries','members','repayments'],'readwrite',async s=>{
      const table=s('repayments');
      const [entries,members,payments]=await Promise.all(['entries','members','repayments'].map(key=>result(s(key).getAll())));
      if(typeof id!=='string'||!/^[A-Za-z0-9_.:-]{1,128}$/.test(id) || from===to || !Number.isSafeInteger(cents) || cents<1 ||
        !SplitTools.currencies.includes(currency))throw Error('还款信息无效，请重新选择。');
      const existing=payments.find(p=>p.id===id);
      if(existing) {
        if(existing.from===from && existing.to===to && existing.currency===currency && existing.cents===cents && !existing.voidedAt)return existing;
        throw Error('这次操作已有记录，请重新查看。');
      }
      if(repaymentState(entries,payments,currency,members)!==expected)throw Error('成员或该币种账目已有变更。请重新核对后登记。');
      const match=SplitTools.summarize(entries,members,currency,payments).transfers.find(t=>t.from===from && t.to===to);
      if(!match || cents>match.cents)throw Error('金额须大于零，且不能超过这条建议的待还金额。');
      if(payments.length>=10000)throw Error('当前活动已达 10,000 条还款记录上限。');
      const payment={id,from,to,currency,cents,created:new Date().toISOString()};
      await result(table.add(payment));return payment;
    });
  }
  function voidRepayment(id) {
    return transact(['repayments'],'readwrite',async s=>{
      const table=s('repayments'),current=await result(table.get(id));
      if(!current || current.voidedAt)throw Error('这笔还款已撤销或记录不存在。');
      await result(table.put({...current,voidedAt:new Date().toISOString()}));
    });
  }
  function snapshot() {
    return transact(ledgerStores,'readonly',async s=>{
      const [members,entries,saved,repayments]=await Promise.all([result(s('members').getAll()),result(s('entries').getAll()),result(s('drafts').get('saved')),result(s('repayments').getAll())]);
      const dated=saved?.draft?.data?.expense_date || entries.some(e=>e.expense_date);
      const version=dated?4:entries.some(e=>e.statusHistory?.length)?3:repayments.length?2:1;
      return {format:SplitBackup.format,version,exportedAt:new Date().toISOString(),members,entries,saved:saved||empty,
        ...(version>=2?{repayments}:{})};
    });
  }
  function restore(backup,bookId) {
    SplitBackup.inspect(backup);
    return transact(ledgerStores,'readwrite',async s=>{
      const [members,entries,saved,payments]=await Promise.all([result(s('members').count()),result(s('entries').count()),result(s('drafts').get('saved')),result(s('repayments').count())]);
      if(members || entries || payments || saved?.draft || saved?.version) throw Error('此账本已有成员、费用或草稿记录。请在另一个空账本中恢复。');
      await Promise.all([...backup.members.map(m=>result(s('members').add(m))),...backup.entries.map(e=>result(s('entries').add(e))),
        ...(backup.repayments||[]).map(p=>result(s('repayments').add(p))),
        result(s('drafts').put(backup.saved,'saved'))]);
    },bookId);
  }
  return {list,saveMember,eligibility,saveEntry,setExpenseStatus,getDraft,writeDraft,snapshot,restore,repaymentState,recordRepayment,voidRepayment};
})();
