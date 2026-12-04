'use strict';
(() => {
  const {byId:$, el, api, service} = Studio;
  const {labels, modeOf, major, problem, quote, summarize, parse, samples} = SplitTools;
  let members=[], names={}, records=[], repayments=[], saved={version:0,draft:null};
  let draftKey = 'split-studio-draft-v1-' + (service?'api':'device');
  let intakeReady=false;
  let activityUI=null;
  let canChangeExpenseStatus=!service && Boolean($('voided-expenses'));
  let draft=null, shareInputs={}, modelName=null, ready=false, working=false, committing=false, refreshSerial=0;
  let ledgerAccessMessage='账本正在打开，请稍后再试。';
  let rateRequest=null, rateSource='manual', rateDate=null, rateMessage='';
  const ledgerPageSize=20, ledgerPages={ledger:0,voided:0};
  const ledgerDateFormat=new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit'});
  let displayedBills={currency:'',entries:[],voided:[]}, searchIndex=new Map();
  let currencyViewKey='',preferredUnit='';
  function rememberUnit(unit) {
    if(!SplitTools.currencies.includes(unit))return;
    preferredUnit=unit;
    $('currency-view').value=unit;
    try {(service?sessionStorage:localStorage).setItem(currencyViewKey,unit);} catch { /* Remains available in this tab. */ }
  }
  function suggestedView() {
    if(preferredUnit) return preferredUnit;
    const open=records.filter(entry=>!SplitTools.isVoided(entry));
    const choices=[...open.map(e=>e.fx?.currency||e.currency),...repayments.filter(p=>!p.voidedAt).map(p=>p.currency)];
    if(!choices.length) choices.push(...records.map(e=>e.fx?.currency||e.currency));
    return choices.includes('AUD')?'AUD':choices.find(unit=>SplitTools.currencies.includes(unit)) || 'AUD';
  }
  function id() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes=crypto.getRandomValues(new Uint8Array(16)); bytes[6]=(bytes[6]&15)|64; bytes[8]=(bytes[8]&63)|128;
    const s=Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
    return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-');
  }
  const active=()=>members.filter(m=>m.active!==false);
  const button=(label,cls,action)=>{
    const b=el('button',label,cls);b.type='button';b.onclick=action;return b;
  };
  const historyName=m=>(names[m] || '未知成员')+(members.find(p=>p.id===m)?.active===false?'（已移出）':'');
  let channel=null;
  const statementImages=$('preview-statement-image') && typeof setupStatementImages==='function'?setupStatementImages():null;
  if(!statementImages && $('preview-statement-image'))$('preview-statement-image').hidden=true;
  const repaymentUI=!service && $('repayment-dialog') && typeof setupRepayments==='function'?setupRepayments({
    nameOf:historyName,newId:id,changed:async()=>{channel?.postMessage('refresh');await refresh();}}):null;
  function status(message, error=false) {
    $('split-status').classList.toggle('error',error);
    $('split-status').textContent=message;
  }
  function avatar(m) {
    const x=el('span',[...(names[m] || '？')].at(-1),'avatar');x.dataset.person=m;x.setAttribute('aria-hidden','true');return x;
  }
  async function refresh() {
    const serial=++refreshSerial;
    const state=service?null:await SplitDevice.snapshot();
    const [roster,own,stored]=state?[state.members,state.entries,state.saved]:
      await Promise.all([api('members'),api(canChangeExpenseStatus?'entries?include_voided=true':'entries'),api('draft')]);
    if(serial!==refreshSerial)return;
    const changed=JSON.stringify(members)!==JSON.stringify(roster);
    members=roster;names=Object.fromEntries(members.map(m=>[m.id,m.name]));saved=stored;
    own.sort((a,b)=>String(b.created).localeCompare(String(a.created)));
    records=own;repayments=state?.repayments||[];
    $('currency-view').value=suggestedView();
    searchIndex=new Map(records.map(entry=>[entry.id,billSearchText(entry)]));
    const rosterNow=active();
    $('expense-text').placeholder=rosterNow.length>1?
      '例如：晚餐共 80 元，'+rosterNow[0].name+'垫付，'+rosterNow[0].name+'和'+rosterNow[1].name+'平摊。':
      '谁垫了多少钱？写下费用和一起分摊的人。';
    $('crew-faces').replaceChildren(...rosterNow.slice(0,3).map(m=>el('i',[...m.name].at(-1))));
    $('crew-names').textContent=rosterNow.length ? rosterNow.slice(0,3).map(m=>m.name).join('、')+(rosterNow.length>3?' 等 '+rosterNow.length+' 人':''):'尚未添加成员';
    $('member-count').textContent=rosterNow.length+' 人';
    $('slip-members').hidden=!rosterNow.length;
    $('manage-members').textContent='管理同行人 · '+rosterNow.length+' 人';
    $('empty-roster').hidden=Boolean(rosterNow.length);
    for(const chip of document.querySelectorAll('[data-example]'))chip.disabled=!rosterNow.length;
    if(changed && $('member-dialog').open) renderRoster();
    if(changed && draft) {
      renderPeople(draft.data);renderValueFields(draft.data);renderItems(readItems());updatePreview();
    }
    showSaved();
    renderLedger();
    if (pendingBackup && $('backup-dialog').open) updateRestore();
  }
  function ledgerDate(timestamp) {
    const date=new Date(timestamp);
    return timestamp && Number.isFinite(date.valueOf())?ledgerDateFormat.format(date):'';
  }
  function billSearchText(r) {
    const involved=new Set([r.payer,...r.people]);
    const fields=[r.description,r.expense_date,ledgerDate(r.created),r.currency,r.fx?.currency];
    for(const item of r.items||[]){fields.push(item.description);for(const member of item.people||[])involved.add(member);}
    for(const member of involved)fields.push(names[member]);
    return fields.filter(Boolean).join(' ').normalize('NFKC').toLowerCase();
  }
  function matchesBill(r,terms) {
    const text=searchIndex.get(r.id)||'';
    return terms.every(term=>{
      if(/^\d+(?:\.\d{1,2})?$/.test(term)) {
        const value=SplitTools.cents(term);
        if(value!==null && (value===SplitTools.cents(r.amount) || (r.fx && value===SplitTools.convertedCents(r.amount,r.fx.rate))))return true;
        return (terms.length>1 && text.includes(term)) || text.split(' ').includes(term);
      }
      return text.includes(term);
    });
  }
  function pageOf(rows,area,reveal) {
    if(!$(area+'-pages'))return rows;
    const pageCount=Math.max(1,Math.ceil(rows.length/ledgerPageSize));
    const index=reveal?rows.findIndex(r=>(r.entry||r).id===reveal):-1;
    const page=index<0?Math.max(0,Math.min(ledgerPages[area],pageCount-1)):Math.floor(index/ledgerPageSize);
    ledgerPages[area]=page;
    $(area+'-pages').hidden=pageCount===1;
    $(area+'-prev').disabled=page===0;
    $(area+'-next').disabled=page===pageCount-1;
    $(area+'-page').textContent=(page+1)+' / '+pageCount+' 页';
    return rows.slice(page*ledgerPageSize,(page+1)*ledgerPageSize);
  }
  function renderVisibleBills(reveal) {
    const {currency,entries,voided}=displayedBills, input=$('ledger-search');
    if(input){
      $('ledger-find').hidden=records.length<12 && !input.value;
      $('clear-ledger-search').hidden=!input.value;
    }
    const terms=(input?.value||'').normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hits=terms.length?entries.filter(x=>matchesBill(x.entry,terms)):entries;
    const voidHits=terms.length?voided.filter(x=>matchesBill(x,terms)):voided;
    if(input) {
      $('ledger-matches').textContent=terms.length?'有效 '+hits.length+' 笔，已作废 '+voidHits.length+' 笔。总支出与应还款仍按 '+currency+' 整本账计算。':'';
      const others=$('ledger-other-currencies');others.replaceChildren();
      if(terms.length && !hits.length && !voidHits.length){
        const counts=new Map();
        for(const r of records) {
          const unit=r.fx?.currency||r.currency;
          if(unit!==currency && matchesBill(r,terms))counts.set(unit,(counts.get(unit)||0)+1);
        }
        for(const [unit,count] of counts)others.append(button('查看 '+unit+' 的 '+count+' 笔','quiet',()=>{
          rememberUnit(unit);renderLedger();input.focus();
        }));
      }
    }
    const expanded=new Set([...$('ledger').querySelectorAll('details[open]')].map(row=>row.dataset.id));
    $('ledger').replaceChildren();
    for (const {entry:r,allocation:q} of pageOf(hits,'ledger',reveal)) {
      const entry=el('details',null,'ledger-entry'), line=el('summary',null,'ledger-row'), copy=el('div',null,'row-copy');
      entry.dataset.id=r.id;entry.open=expanded.has(r.id);
      const date=ledgerDate(r.created);
      copy.append(el('strong',r.description),el('small',[r.expense_date?'消费 '+r.expense_date:date?'入账 '+date:'',historyName(r.payer)+'垫付',labels[modeOf(r)],r.people.length+'人'].filter(Boolean).join(' · ')));
      line.append(avatar(r.payer),copy,el('span',major(q.cents),'amt'));
      const detail=el('div',null,'entry-allocations');
      if(r.expense_date && date)detail.append(el('p','入账 '+date,'hint'));
      if(r.fx) detail.append(el('p','票面 '+r.currency+' '+r.amount+' · '+exchangeLabel(r),'bill-exchange'));
      if(r.receipt) detail.append(receiptEvidence(r.receipt));
      if(modeOf(r)==='items') {
        const lines=el('ul',null,'entry-items');
        for(const item of r.items) {
          const line=el('li');
          line.append(el('strong',item.description),el('span',r.currency+' '+item.amount),
            el('small',item.people.map(historyName).join('、')));
          lines.append(line);
        }
        detail.append(lines);
      }
      for (const share of q.shares) detail.append(shareLine(share,r,r.fx?.currency||r.currency));
      if(modeOf(r)==='items') {
        const transfers=el('div',null,'entry-transfers');
        renderBillTransfers(transfers,q,r);detail.append(transfers);
      }
      const action=button('编辑账单','edit-entry',()=>openEntry(r));
      detail.append(action);
      if(canChangeExpenseStatus)detail.append(statusAction(r,'void'));
      if(r.statusHistory?.length)detail.append(expenseHistory(r));
      entry.append(line,detail);$('ledger').append(entry);
    }
    if($('voided-expenses')) {
      const openedVoids=new Set([...$('voided-list').querySelectorAll('details[data-id][open]')].map(row=>row.dataset.id));
      $('voided-expenses').hidden=!voidHits.length;
      if(terms.length && !hits.length && voidHits.length)$('voided-expenses').open=true;
      $('voided-summary').textContent='已作废费用 · '+voidHits.length+' 笔';
      $('voided-list').replaceChildren(...pageOf(voidHits,'voided',reveal).map(r=>{
        const row=el('details'),summary=el('summary',r.description+' · '+r.currency+' '+r.amount),detail=el('div',null,'entry-allocations');
        row.dataset.id=r.id;row.open=openedVoids.has(r.id);
        const dates=[r.expense_date?'消费 '+r.expense_date:'',r.created?'入账 '+ledgerDate(r.created):''].filter(Boolean);
        if(dates.length)detail.append(el('p',dates.join(' · '),'hint'));
        detail.append(el('p',historyName(r.payer)+'垫付 · '+r.people.map(historyName).join('、')+'分摊','hint'));
        if(r.fx)detail.append(el('p',exchangeLabel(r),'hint'));
        if(r.items)for(const item of r.items)detail.append(el('div',item.description+' · '+r.currency+' '+item.amount,'hint'));
        if(r.receipt)detail.append(receiptEvidence(r.receipt));
        detail.append(expenseHistory(r),statusAction(r,'restore'));row.append(summary,detail);return row;
      }));
    }
    if (!hits.length) $('ledger').append(el('p',terms.length?currency+' 中没有匹配的有效费用。':voided.length?'此币种暂无有效费用。':records.length?'此币种暂无账单，可在「已入账支出」旁切换币种。':'确认第一笔草稿后，可在这里核对和修改费用。','hint'));
  }
  function renderLedger() {
    const currency=$('currency-view').value;
    const alternate=$('ledger-currency-hint');
    if(alternate) {
      alternate.replaceChildren();
      const currencies=new Set([...records.map(e=>e.fx?.currency||e.currency),...repayments.map(p=>p.currency)]);
      if(!currencies.has(currency)) {
        for(const unit of currencies) if(SplitTools.currencies.includes(unit)) {
          alternate.append(button('查看 '+unit+' 账目','quiet',()=>{
            rememberUnit(unit);renderLedger();$('currency-view').focus();
          }));
        }
      }
      alternate.hidden=!alternate.childElementCount;
    }
    const {entries,balances,transfers,total,payments}=summarize(records,members,currency,repayments);
    const voided=records.filter(r=>SplitTools.isVoided(r) && (r.fx?.currency||r.currency)===currency);
    if(currency!==displayedBills.currency)ledgerPages.ledger=ledgerPages.voided=0;
    displayedBills={currency,entries,voided};renderVisibleBills();
    $('total').replaceChildren(el('i',currency+' '),document.createTextNode(major(total)));
    $('entry-count').textContent=entries.length+' 笔支出';
    $('ledger-unit').textContent=currency;
    $('balances').replaceChildren();
    const absMax=Math.max(1,...Object.values(balances).map(Math.abs));
    for (const m of members.filter(m=>m.active!==false || balances[m.id])) {
      const v=balances[m.id], row=el('div',null,'balance-row'), copy=el('div',null,'row-copy'), bar=el('div',null,'bar'), fill=el('span');
      fill.style.width=(Math.abs(v)/absMax*100)+'%';bar.append(fill);
      copy.append(el('strong',historyName(m.id)),bar);
      row.append(avatar(m.id),copy,el('span',v===0?'已结清':(v>0?'应收 ':'应付 ')+major(Math.abs(v)),v>0?'credit':'debit'));
      $('balances').append(row);
    }
    const lines=transfers.length?transfers.map(t=>transferLine(t,currency)):
      [entries.length || payments.length?'本币种的应收与应付已抵消。':'此币种有已入账费用后，可查看组内应付金额。'];
    $('settlement').replaceChildren(...lines.map(t=>el('span',t,'transfer')));
    $('open-statement').hidden=!records.some(r=>!SplitTools.isVoided(r))&&!repayments.some(p=>!p.voidedAt);
    if($('service-settlement-hint'))$('service-settlement-hint').hidden=!service||!transfers.length;
    repaymentUI?.update(currency,transfers,repayments,records,members);
    if ($('statement-dialog').open) {updateRecipients();renderStatement();}
  }
  function expenseHistory(r) {
    const details=el('details'),list=el('ul',null,'expense-history');
    for(const e of r.statusHistory)list.append(el('li',new Date(e.at).toLocaleString('zh-CN')+' · '+(e.action==='void'?'作废费用':'恢复费用')));
    details.append(el('summary','费用状态记录'),list);return details;
  }
  function statusAction(r,action) {
    const voiding=action==='void';
    const control=button(voiding?'作废费用':'恢复费用','expense-status-action',async()=>{
      const prompt=voiding?'作废「'+r.description+'」？该笔将从支出和分摊中移出，已登记的还款保留，之后可恢复。':
        '恢复「'+r.description+'」？这笔原费用将重新计入分摊。';
      if(!window.confirm(prompt))return;
      control.disabled=true;
      try {
        const version=r.version??1;
        if(service)await api('entries/'+r.id+'/status',{version,action},'PUT');
        else await SplitDevice.setExpenseStatus(r.id,version,action);
        channel?.postMessage('refresh');await refresh();
        status((voiding?'已作废':'已恢复')+'「'+r.description+'」，余额已更新。');
        renderVisibleBills(r.id);
        const target=voiding?$('voided-expenses'):$('ledger');
        if(voiding)target.open=true;
        const row=[...target.querySelectorAll('details[data-id]')].find(row=>row.dataset.id===r.id);
        row?.querySelector('summary')?.focus({preventScroll:true});
      } catch(error){status(error.message,true);await refresh().catch(()=>{});}
      finally {control.disabled=false;}
    });
    return control;
  }
  function groupStatement(currencies=SplitTools.currencies) {
    const details=$('statement-details').checked, sections=[];
    for (const currency of currencies) {
      const {entries,total,transfers,payments}=summarize(records,members,currency,repayments);
      if (!entries.length && !payments.length) continue;
      const lines=[currency+' 结算 · '+entries.length+' 笔，共 '+currency+' '+major(total)];
      if(payments.length)lines.push('剩余金额已扣除 '+payments.length+' 笔已登记的线下还款。');
      lines.push(...(transfers.length?transfers.map(t=>transferLine(t,currency)):['应收与应付已抵消。']));
      if (details) {
        lines.push('费用明细');
        for (const {entry,allocation} of entries) {
          const ticket=entry.fx?'（票面 '+entry.currency+' '+entry.amount+'）':'';
          lines.push((entry.expense_date?'消费 '+entry.expense_date+' · ':'')+entry.description+' · '+historyName(entry.payer)+'垫付 · '+currency+' '+major(allocation.cents)+ticket);
        }
      }
      sections.push(lines.join('\n'));
    }
    return sections.length?['小组结算清单',...sections,'金额根据已入账费用及有效还款记录计算，供组员核对。实际转账请自行确认。'].join('\n\n'):'';
  }
  function updateRecipients() {
    const select=$('statement-recipient'), previous=select.value;
    const options=document.createElement('optgroup');
    options.label='个人对账单';
    for(const m of members) options.append(new Option(historyName(m.id),String(m.id)));
    select.replaceChildren(new Option('全组 · 总结算','group'),options);
    select.value=previous;
  }
  function renderStatement() {
    const recipient=$('statement-recipient').value,group=recipient==='group';
    const text=group?groupStatement():personalStatement(records,members,Number(recipient),historyName,repayments);
    const unit=$('currency-view').value;
    const imageText=group?groupStatement([unit]):personalStatement(records,members,Number(recipient),historyName,repayments,[unit]);
    statementImages?.setSource(unit,recipient,imageText);
    $('statement-detail-option').hidden=!group;
    $('statement-title').textContent=group?'小组结算清单':'个人对账单';
    $('statement-privacy').textContent=group?($('statement-details').checked?'含同行人的称呼、结算金额、费用明细和已填写的消费日期。':'全组清单包含同行人的称呼和建议转账金额。'):
      '只附本人参与或垫付的费用、本人菜项、本人已登记的还款，以及相关对象的称呼。小票原文与照片留在账本。';
    $('statement-text').placeholder=group?'':'这位成员还没有参与或垫付的已入账费用。';
    $('copy-statement').disabled=$('download-statement').disabled=!text;
    if ($('statement-text').value!==text) {
      $('statement-text').value=text;
      $('statement-status').textContent='';
    }
  }
  $('open-statement').onclick=()=>{
    $('statement-details').checked=false;
    updateRecipients();$('statement-recipient').value='group';
    renderStatement();
    $('statement-status').textContent='';
    $('statement-dialog').showModal();
  };
  $('statement-details').onchange=renderStatement;
  $('statement-recipient').onchange=renderStatement;
  $('statement-dialog').onclose=()=>statementImages?.close();
  $('close-statement').onclick=()=>$('statement-dialog').close();
  let pendingBackup=null, reservedRestoreBook=null, backupSerial=0, restoring=false;
  const backupMessage=text=>{$('backup-message').textContent=text;};
  const noStorage=error=>error?.name==='QuotaExceededError' || /quota.*exceed/i.test(error?.message||'');
  const storageHint='此设备存储空间不足，本次未写入账目。释放空间后可直接重试。';
  function canLeaveActivity() {
    if(working || committing || changingMember || readingReceipt)throw Error('当前操作尚未完成，请稍后再切换。');
    const unsaved=draft && (draft.dirty || draft.id!==saved.draft?.id || draft.baseDraftVersion!==saved.version);
    const typed=$('expense-text').value.trim()!==(draft?.text||'').trim();
    return !(unsaved || typed) || window.confirm('当前有未保存的描述或草稿修改。放弃这些编辑并切换活动？');
  }
  function leaveActivity(){for(const suffix of ['','-compose','-receipt'])setTabValue(suffix,null);}
  function restoreConflict() {
    if(members.length || records.length || saved.draft || saved.version) return '当前账本已有成员、费用或草稿记录。可选择「恢复为独立活动」保留两本账。';
    if(draft || $('expense-text').value.trim()) return '当前还有编辑中的费用。请先处理草稿和输入栏，再恢复。';
    return '';
  }
  function updateRestore() {
    const conflict=restoreConflict();
    $('restore-backup').disabled=!pendingBackup || restoring || Boolean(conflict);
    backupMessage(conflict || '请核对文件中的成员人数和金额，再确认恢复。');
  }
  function resetBackup() {
    ++backupSerial;pendingBackup=null;reservedRestoreBook=null;$('backup-file').value='';
    $('backup-without-pictures').hidden=true;
    $('restore-as-activity').open=false;$('import-activity-name').value='';
    $('backup-preview').hidden=true;$('restore-backup').disabled=true;backupMessage('');
  }
  $('open-backup').onclick=()=>{
    resetBackup();$('backup-actions').hidden=service;
    $('save-backup').disabled=$('pick-backup').disabled=!ready;
    $('backup-info').textContent=service?'本机备份适用于保存在浏览器里的设备版账本。当前账本保存在服务端会话中。':
      '可将当前活动的费用、小票凭证、成员、还款和已保存草稿恢复到空账本或新活动。备份在浏览器内完成，每个文件最多 '+SplitBackup.limitMiB+' MiB。';
    $('backup-dialog').showModal();
    if(!service && !ready) backupMessage(ledgerAccessMessage);
  };
  $('close-backup').onclick=()=>{if(!restoring)$('backup-dialog').close();};
  $('backup-dialog').oncancel=e=>{if(restoring)e.preventDefault();};
  $('backup-dialog').onclose=resetBackup;
  async function saveBackup(ledgerOnly) {
    if(service || !ready || restoring) return;
    resetBackup();
    if(draft && (draft.dirty || draft.id!==saved.draft?.id || draft.baseDraftVersion!==saved.version)) {
      backupMessage('先在费用表单中保存或取消当前草稿，再下载备份。');return;
    }
    if($('expense-text').value.trim()!==(draft?.text||'').trim()){
      backupMessage('输入栏还有未保存的描述。请先生成并保存草稿，或清空输入栏。');return;
    }
    const serial=backupSerial;
    try {
      const backup=await SplitDevice.snapshot();
      if(serial!==backupSerial) return;
      const summary=SplitBackup.inspect(backup);
      if(!summary.members && !summary.entries && !summary.draft) {backupMessage('这个账本还没有可备份的内容。');return;}
      const pictures=SplitBackup.pictures(backup);
      const data=ledgerOnly?SplitBackup.withoutPictures(backup):backup;
      const file=ledgerOnly || pictures.bytes<=SplitBackup.limit?new Blob([JSON.stringify(data)],{type:'application/json;charset=utf-8'}):null;
      if(!file || file.size>SplitBackup.limit) {
        if(!ledgerOnly && pictures.count) {
          $('backup-without-pictures').hidden=false;
          backupMessage('含票图的完整备份超过 '+SplitBackup.limitMiB+' MiB。你可以另存一份不含图片的账目。');
          $('save-ledger-only').focus();
        }else backupMessage('仅账目数据已超过 '+SplitBackup.limitMiB+' MiB，本次未生成文件。');
        return;
      }
      const url=URL.createObjectURL(file), anchor=document.createElement('a');
      const label=activityUI.name().replace(/[<>:"/\\|?*]/g,'_');
      anchor.href=url;anchor.download=(ledgerOnly?'SplitAgent-仅账目-不含票图-':'SplitAgent-账本-')+label+'-'+backup.exportedAt.slice(0,10)+'.json';
      document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
      backupMessage(ledgerOnly?'已生成不含票图的账目文件，活动中的图片仍然保留。':'已生成备份文件，请在浏览器下载记录中查看。');
    } catch(error){if(serial===backupSerial)backupMessage(error.message);}
  }
  $('save-backup').onclick=()=>saveBackup(false);
  $('save-ledger-only').onclick=()=>saveBackup(true);
  $('pick-backup').onclick=()=>{if(!service && ready && !restoring)$('backup-file').click();};
  $('backup-file').onchange=async e=>{
    if(service || !ready || restoring)return;
    const file=e.target.files[0];resetBackup();
    if(!file)return;
    const serial=backupSerial;
    try {
      if(file.size>SplitBackup.limit) throw Error('文件超过 '+SplitBackup.limitMiB+' MiB 上限。请选择由本机备份导出的有效文件。');
      const text=await file.text();
      if(serial!==backupSerial)return;
      let parsed;
      try { parsed=JSON.parse(text); } catch {throw Error('文件不是有效 JSON。请重新选择 SplitAgent 备份。');}
      const summary=SplitBackup.inspect(parsed);
      if(!summary.members && !summary.entries && !summary.draft)throw Error('该备份没有成员、账单或已保存的草稿。');
      pendingBackup=parsed;
      $('backup-counts').textContent=summary.members+' 位成员（含 '+summary.inactive+' 位已移出） · '+summary.entries+(summary.voided?' 笔有效费用 · '+summary.voided+' 笔已作废 · ':' 笔费用 · ')+(summary.repayments?summary.repayments+' 条还款记录 · ':'')+(summary.draft?'1 份已保存草稿':'无已保存草稿');
      const photos=SplitBackup.pictures(parsed).count;
      $('backup-counts').append(photos?' · 含 '+photos+' 张票图':' · 无票图');
      $('backup-totals').textContent=summary.totals.length?'各币种合计　'+summary.totals.join(' / '):'尚无已入账金额';
      $('backup-preview').hidden=false;updateRestore();
      $('restore-as-activity').open=Boolean(restoreConflict());
    } catch(error) {if(serial===backupSerial)backupMessage(error.message);}
  };
  $('restore-backup').onclick=async()=>{
    if(service || !ready || !pendingBackup || restoring)return;
    if(restoreConflict()){updateRestore();return;}
    const backup=pendingBackup;
    restoring=true;
    for(const id of ['pick-backup','save-backup','restore-backup','close-backup']) $(id).disabled=true;
    let restored=false;
    try {
      await SplitDevice.restore(backup);
      restored=true;
      resetBackup();channel?.postMessage('refresh');
      await refresh();backupMessage('账本已恢复。关闭此窗口可继续使用。');
    } catch(error){
      if(!restored && noStorage(error)) {
        $('restore-backup').disabled=Boolean(restoreConflict());backupMessage(storageHint);return;
      }
      pendingBackup=null;$('backup-preview').hidden=true;
      backupMessage(restored?'账本已恢复到此浏览器，请刷新页面查看。':error.message);
    }
    finally {
      restoring=false;
      for(const id of ['pick-backup','save-backup','close-backup']) $(id).disabled=false;
    }
  };
  $('import-activity').onsubmit=async e=>{
    e.preventDefault();
    if(service || !ready || !pendingBackup || restoring)return;
    const backup=pendingBackup;
    let created=null,imported=false;
    try {
      if(!canLeaveActivity())return;
      restoring=true;$('backup-actions').inert=true;
      const name=$('import-activity-name').value.normalize('NFKC').trim();
      created=reservedRestoreBook?.name===name?reservedRestoreBook:await SplitActivities.save(name);
      reservedRestoreBook=created;
      activityUI.changed();
      await SplitDevice.restore(backup,created.id);imported=true;
      await activityUI.go(created.id);
    } catch(error) {
      const detail=noStorage(error)?storageHint:error.message;
      const message=!created?detail:imported?'备份已恢复到「'+created.name+'」，可从活动菜单打开。':
        '「'+created.name+'」恢复未完成。'+detail;
      backupMessage(message);
    } finally {restoring=false;$('backup-actions').inert=false;}
  };
  $('copy-statement').onclick=async()=>{
    const field=$('statement-text'),text=field.value,recipient=$('statement-recipient').value;
    try {
      await navigator.clipboard.writeText(text);
      if(field.value===text)$('statement-status').textContent=recipient==='group'?'已复制，可粘贴到群聊。':'已复制，可单独发给这位成员。';
    } catch {
      if(field.value!==text)return;
      field.focus();field.select();
      $('statement-status').textContent='已选中清单，请使用系统复制，或保存文本。';
    }
  };
  $('download-statement').onclick=()=>{
    const file=new Blob(['\uFEFF',$('statement-text').value],{type:'text/plain;charset=utf-8'});
    const url=URL.createObjectURL(file), anchor=document.createElement('a');
    anchor.href=url;anchor.download=$('statement-recipient').value==='group'?'SplitAgent-结算清单.txt':'SplitAgent-个人对账单.txt';
    document.body.append(anchor);anchor.click();anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
  function transferLine(transfer,currency) {
    return historyName(transfer.from)+' → '+historyName(transfer.to)+' '+currency+' '+major(transfer.cents);
  }
  function readForm() {
    const items=$('split-mode').value==='items'?readItems():null;
    const people=items?[...new Set(items.flatMap(item=>item.people))].sort((a,b)=>a-b):
      [...document.querySelectorAll('#participants input:checked')].map(box=>Number(box.value));
    const values=Object.fromEntries([...$('split-values').querySelectorAll('input[data-person]')]
      .filter(input=>people.includes(Number(input.dataset.person)))
      .map(input=>[input.dataset.person,input.value.trim()]));
    const data={description:$('description').value.trim(),amount:$('amount').value.trim(),currency:$('currency').value,
      payer:Number($('payer').value)||null,people,split_mode:$('split-mode').value,split_values:values};
    if($('expense-date')?.value)data.expense_date=$('expense-date').value;
    if(items) {data.items=items;data.split_values={};}
    if(draft?.data.receipt) data.receipt=draft.data.receipt;
    if($('fx-currency').value) data.fx={currency:$('fx-currency').value,rate:$('fx-rate').value.trim(),source:rateSource,date:rateDate};
    return data;
  }
  function exchangeLabel(d) {
    return '1 '+d.currency+' = '+d.fx.rate+' '+d.fx.currency+'（'+(d.fx.source==='frankfurter'?'Frankfurter 参考汇率 · '+d.fx.date:'约定汇率')+'）';
  }
  function receiptEvidence(receipt) {
    const details=el('details',null,'bill-evidence');
    details.append(el('summary','查看小票'+(receipt.amount?' · '+[receipt.currency,receipt.amount].filter(Boolean).join(' '):'')));
    if(receipt.source) details.append(el('p',receipt.source));
    if(receipt.image?.startsWith('data:image/jpeg;base64,')) {
      function showImage(){
        if(!details.open)return;
        const img=el('img');img.src=receipt.image;img.alt='本账单的小票缩略图';details.append(img);
        details.removeEventListener('toggle',showImage);
      }
      details.addEventListener('toggle',showImage);
    }
    return details;
  }
  function resetExchange(base,fx) {
    rateRequest?.abort();rateRequest=null;rateMessage='';
    rateSource=fx?.source||'manual';rateDate=fx?.date||null;
    const select=$('fx-currency');
    for(const option of select.options) option.disabled=Boolean(option.value && option.value===base);
    select.disabled=!base;select.value=fx?.currency && fx.currency!==base ? fx.currency : '';
    $('fx-rate').value=select.value ? fx.rate : '';
    $('fetch-fx').disabled=false;
  }
  function refreshExchange(d) {
    $('fx-fields').hidden=!d.fx;
    if(!d.fx) return;
    $('fx-label').textContent='1 '+d.currency+' 等于多少 '+d.fx.currency+'？';
    const converted=SplitTools.convertedCents(d.amount,d.fx.rate);
    const source=rateSource==='frankfurter'?'Frankfurter · '+rateDate:'约定汇率';
    const total=converted===null?'':source+' · 换算合计 '+d.fx.currency+' '+major(converted);
    $('fx-note').textContent=[rateMessage,total].filter(Boolean).join('　') || '可填银行卡实际汇率，或联网取参考汇率。';
  }
  $('fetch-fx').onclick=async()=>{
    if(!draft||committing) return;
    const base=$('currency').value,target=$('fx-currency').value;
    if(!base||!target||base===target) return;
    rateRequest?.abort();
    const request=new AbortController();rateRequest=request;
    const timeout=setTimeout(()=>request.abort(),10000);
    $('fetch-fx').disabled=true;rateMessage='正在获取参考汇率…';updatePreview();
    try {
      const response=await fetch('https://api.frankfurter.dev/v2/rate/'+base+'/'+target,{signal:request.signal,credentials:'omit',referrerPolicy:'no-referrer'});
      if(!response.ok) throw Error();
      const value=await response.json(), rate=String(value.rate);
      if(value.base!==base||value.quote!==target||!/^\d{4}-\d{2}-\d{2}$/.test(value.date)||
          !/^\d{1,6}(?:\.\d{1,8})?$/.test(rate)||Number(rate)<=0) throw Error();
      if(request!==rateRequest) return;
      $('fx-rate').value=rate;rateSource='frankfurter';rateDate=value.date;rateMessage='';draft.dirty=true;
    } catch {
      if(request===rateRequest) rateMessage='暂时取不到参考汇率，可填写实际汇率。';
    } finally {
      clearTimeout(timeout);
      if(request===rateRequest) {rateRequest=null;$('fetch-fx').disabled=false;updatePreview();}
    }
  };
  function shareLine(share,d,unit=d.currency) {
    const row=el('div',null,'quote-line'), mode=modeOf(d), value=d.split_values?.[share.id];
    const suffix=mode==='ratio'?' · '+value+' 份':mode==='percentage'?' · '+value+'%':'';
    row.append(el('span',historyName(share.id)+suffix),el('strong',unit+' '+major(share.cents)));
    return row;
  }
  function renderBillTransfers(container,allocation,data) {
    const unit=data.fx?.currency||data.currency;
    const payments=SplitTools.billTransfers(allocation,data.payer);
    container.replaceChildren(el('h4','本单应付给垫付人'),
      ...(payments.length?payments.map(t=>el('p',transferLine(t,unit))):[el('p','本单无需相互付款。')]));
  }
  function readItems() {
    return [...$('item-rows').children].map(row=>({
      description:row.querySelector('.item-description').value.trim(),amount:row.querySelector('.item-amount').value.trim(),
      people:[...row.querySelectorAll('input:checked')].map(box=>Number(box.value))
    }));
  }
  function itemRow(item) {
    const row=el('div',null,'item-row'), fields=el('div',null,'item-fields');
    const description=el('input',null,'item-description'), amount=el('input',null,'item-amount');
    description.value=item.description||'';description.maxLength=100;description.placeholder='菜品或费用名称';
    amount.value=item.amount||'';amount.type='text';amount.inputMode='text';amount.maxLength=13;amount.placeholder='0.00';
    const nameLabel=el('label','名称','field'), amountLabel=el('label','该项总价','field');
    nameLabel.append(description);amountLabel.append(amount);
    fields.append(nameLabel,amountLabel,button('移除','remove-item',()=>{
      row.remove();draft.dirty=true;updatePreview();
    }));
    const checks=el('fieldset',null,'checks item-people');checks.append(el('legend','谁分这项'));
    for(const member of members) {
      if(member.active===false && !item.people.includes(member.id) && !draft.original?.people.includes(member.id)) continue;
      const label=el('label'),box=el('input');
      box.type='checkbox';box.value=member.id;box.checked=item.people.includes(member.id);
      label.append(box,document.createTextNode(historyName(member.id)));checks.append(label);
    }
    if(active().length>1) checks.append(button('选全组','choose-all item-all',()=>{
      const current=new Set(active().map(m=>m.id));
      for(const box of checks.querySelectorAll('input')) if(current.has(Number(box.value)))box.checked=true;
      checks.dispatchEvent(new Event('input',{bubbles:true}));
    }));
    row.append(fields,checks);return row;
  }
  function renderItems(items) {
    $('item-rows').replaceChildren(...items.map(itemRow));
  }
  $('add-item').onclick=()=>{
    if($('item-rows').childElementCount>=200)return;
    const row=itemRow({description:'',amount:'',people:[]});
    $('item-rows').append(row);draft.dirty=true;updatePreview();row.querySelector('.item-description').focus();
  };
  function itemReconciliation(d) {
    const amounts=d.items.map(item=>SplitTools.lineCents(item.amount));
    if(amounts.includes(null)) return '请核对每一项的票面总价。';
    const sum=amounts.reduce((a,b)=>a+b,0), total=SplitTools.cents(d.amount);
    const summary='明细合计 '+d.currency+' '+major(sum);
    if(!total) return summary+' · 请填写实付总额';
    const difference=total-sum;
    if(!difference) return summary+' · 与实付总额一致';
    return summary+' · '+(difference>0?'还差 ':'超出 ')+major(Math.abs(difference))+'。请对照原票补录或调整明细。';
  }
  function renderValueFields(d) {
    const box=$('split-values'), mode=modeOf(d);
    box.replaceChildren();box.hidden=!d.people.length || !['percentage','exact','ratio'].includes(mode);
    if(box.hidden) return;
    const unit={exact:d.currency || '金额',percentage:'%',ratio:'份'}[mode];
    for(const person of d.people) {
      const row=el('label',null,'split-value-row'), name=el('span',names[person],'name'), input=el('input');
      input.dataset.person=String(person);
      input.type='text';input.inputMode=mode==='ratio'?'numeric':'decimal';input.autocomplete='off';
      input.placeholder=mode==='exact'?'0.00':'—';
      input.setAttribute('aria-label',names[person]+({exact:'分摊金额',percentage:'的百分比',ratio:'的份数'}[mode]));
      input.value=d.split_values?.[person] ?? '';
      row.append(name,input,el('span',unit,'value-unit'));box.append(row);
    }
  }
  function renderPeople(d) {
    const payer=$('payer'), checks=$('participants'), original=draft?.original;
    payer.replaceChildren(new Option('选择付款人',''));checks.replaceChildren(el('legend','参与分摊的成员'));
    for (const m of members) {
      if (m.active!==false || m.id===original?.payer || m.id===d.payer) payer.add(new Option(historyName(m.id),m.id));
      if (m.active===false && !original?.people.includes(m.id) && !d.people.includes(m.id)) continue;
      const label=el('label'), box=el('input');
      box.type='checkbox';box.value=m.id;box.checked=d.people.includes(m.id);
      label.append(box,document.createTextNode(historyName(m.id)));checks.append(label);
    }
    const activeIds=new Set(active().map(m=>m.id));
    if(activeIds.size>1) checks.append(button('选全组','choose-all',()=>{
      for(const box of checks.querySelectorAll('input[type=checkbox]')) {
        if(activeIds.has(Number(box.value))) box.checked=true;
      }
      checks.dispatchEvent(new Event('input',{bubbles:true}));
    }));
    payer.value=d.payer || '';
    payer.disabled=payer.options.length<2;
  }
  function remember() {
    if(service)return;
    try {if(draft)sessionStorage.setItem(draftKey,JSON.stringify(draft));else sessionStorage.removeItem(draftKey);}catch{}
  }
  function setTabValue(suffix,value) {
    if(service)return;
    try {
      if(value===null)sessionStorage.removeItem(draftKey+suffix);
      else sessionStorage.setItem(draftKey+suffix,value);
    }catch{}
  }
  function getTabValue(suffix) {
    try{return service?null:sessionStorage.getItem(draftKey+suffix);}catch{return null;}
  }
  function rememberCompose() {
    if(!intakeReady)return;
    const value=$('expense-text').value;
    const separate=value!==(draft?.text||'');
    setTabValue('-compose',separate?value:null);
    $('tab-edit-hint').hidden=service || !separate || !value.trim();
  }
  $('expense-text').addEventListener('input',rememberCompose);
  function updatePreview(event) {
    if (!draft) return;
    const changed=event?.target.id;
    if(changed==='currency') resetExchange($('currency').value);
    if(changed==='fx-currency') resetExchange($('currency').value,{currency:$('fx-currency').value,rate:''});
    if(changed==='fx-rate'){
      rateRequest?.abort();rateRequest=null;$('fetch-fx').disabled=false;
      rateMessage='';rateSource='manual';rateDate=null;
    }
    let d=readForm();
    const changedMode=event?.target.id==='split-mode';
    if(changedMode && draft.data.split_mode==='items') {
      draft.parkedItems=readItems();
      delete draft.parkedFromScan;
      renderPeople({...d,people:draft.data.people});
      d=readForm();
    }
    if(changedMode && d.split_mode==='items' && !$('item-rows').childElementCount) {
      renderItems([{description:'',amount:'',people:[]}]);d=readForm();
    }
    if(changedMode) shareInputs={};
    else Object.assign(shareInputs,d.split_values);
    if(changedMode || ['currency','participants'].includes(event?.target.id) || event?.target.type==='checkbox') {
      renderValueFields({...d,split_values:shareInputs});d=readForm();
    }
    if(d.split_mode==='items'){delete draft.parkedItems;delete draft.parkedFromScan;}
    draft.data=d;if(event)draft.dirty=true;remember();refreshExchange(d);
    const itemized=d.split_mode==='items';
    const needsMembers=!draft.entryVersion && !active().length;
    $('draft-members').textContent=needsMembers?'先添加成员':'添加或管理成员';
    $('draft-members').classList.toggle('needs-members',needsMembers);
    if(needsMembers)$('draft-members').setAttribute('aria-describedby','draft-hint');
    else $('draft-members').removeAttribute('aria-describedby');
    $('draft-hint').textContent=needsMembers?'添加你和同行人后，回到这笔草稿选择付款人和分摊成员。':draft.note;
    $('participants').hidden=itemized;$('item-editor').hidden=!itemized;
    if(itemized) {
      $('item-reconciliation').textContent=itemReconciliation(d);
      $('add-item').disabled=d.items.length>=200;
    }
    const corrected=d.receipt?.amount && (SplitTools.cents(d.amount)!==SplitTools.cents(d.receipt.amount)||
      d.receipt.currency && d.currency!==d.receipt.currency);
    $('receipt-difference').hidden=!corrected;
    if(corrected) $('receipt-difference').textContent='小票识别为 '+[d.receipt.currency,d.receipt.amount].filter(Boolean).join(' ')+'。请核对手动填写的票面金额和币种。';
    $('participants').querySelector('legend').textContent='参与分摊的成员 · 已选 '+d.people.length+' 人';
    const invalidDay=$('expense-date')?.validity.valid===false;
    const issue=(invalidDay?'请补全或清空消费日期。':'') || SplitDevice.eligibility(d,members,draft.original) || (itemized && d.payer && !d.people.length?
      '请在各项明细下面勾选参与分摊的人。':problem(d,members));
    const q=issue?null:quote(d,members);
    const settlement=q?.settlement||q, unit=d.fx?.currency||d.currency;
    $('split-feedback').textContent=needsMembers?'请先添加这笔费用的成员。':issue || '各成员分摊合计 '+unit+' '+major(settlement.cents);
    $('split-feedback').classList.toggle('invalid',Boolean(issue));
    $('allocation').replaceChildren();$('confirm').disabled=!ready||committing||Boolean(rateRequest)||!q;
    $('save-draft').disabled=committing||Boolean(rateRequest)||invalidDay;
    $('draft-state').textContent=q?(draft.entryVersion?'编辑中':'待确认'):'待补充';
    if (settlement) for(const s of settlement.shares) $('allocation').append(shareLine(s,d,unit));
    $('bill-transfers').hidden=!itemized||!q;
    if(itemized&&q)renderBillTransfers($('bill-transfers'),q,d);
  }
  function showDraft(item) {
    draft=item;const d=item.data;
    shareInputs={...d.split_values};
    draft.baseDraftVersion ??= saved.version;
    $('review-title').textContent=item.entryVersion?'编辑已入账费用':'核对分账草稿';
    $('confirm').textContent=item.entryVersion?'保存修改':'确认入账';
    $('expense-text').value=item.text;rememberCompose();$('description').value=d.description||'';$('amount').value=d.amount||'';$('currency').value=d.currency||'';
    if($('expense-date')){$('expense-date').value=d.expense_date||'';$('expense-date-fields').open=Boolean(d.expense_date);}
    resetExchange(d.currency,d.fx);
    $('draft-evidence').replaceChildren(...(d.receipt?[receiptEvidence(d.receipt)]:[]));
    $('draft-receipt').textContent=d.receipt?'更换小票':'拍照或选图';
    renderPeople(d);$('split-mode').value=modeOf(d);renderItems(d.items||item.parkedItems||[]);
    renderValueFields(d);
    $('draft-hint').textContent=item.note;$('draft-trace').replaceChildren(...item.trace.map(s=>el('li',s)));
    $('draft').hidden=false;updatePreview();
  }
  function clearDraft() {rateRequest?.abort();rateRequest=null;draft=null;remember();$('draft').hidden=true;}
  function mayReplace() {
    return !committing && !working && (!draft?.dirty || window.confirm('放弃当前表单里尚未保存的修改？'));
  }
  function openEntry(r) {
    if(!mayReplace())return;
    const {description,amount,currency,payer,people,split_values}=r;
    const data={description,amount,currency,payer,people:[...people],split_mode:modeOf(r),split_values:{...split_values},
      ...(r.expense_date?{expense_date:r.expense_date}:{}),
      ...(r.items?{items:structuredClone(r.items)}:{}),
      ...(r.fx?{fx:{...r.fx}}:{}),...(r.receipt?{receipt:{...r.receipt}}:{})};
    const meta=r.sample?{}:{entryVersion:r.version||1,original:{payer,people:[...people]}};
    showDraft({id:r.sample?id():r.id,text:'',data,...meta,
      note:r.sample?'已复制示例，可修改后作为新费用入账。':'可修改付款人、分摊成员和金额，保存后会重新计算余额。',
      trace:[r.sample?'从示例复制费用字段':'读取原账单和分摊明细','按币种重新计算每人份额']});
    $('description').focus();
  }
  function showSaved() {
    $('saved-strip').hidden=!saved.draft;
    if(saved.draft)$('saved-title').textContent=saved.draft.data?.description || saved.draft.text || '未命名费用';
  }
  function persistDraft(version,item) {
    if(!service)return SplitDevice.writeDraft(version,item);
    return item?api('draft',{version,draft:item},'PUT'):api('draft?version='+version,null,'DELETE');
  }
  async function saveWorkingDraft() {
    if(!draft||committing||working||rateRequest)return;
    if(saved.draft && saved.draft.id!==draft.id && !window.confirm('用当前草稿替换之前保存的草稿？'))return;
    committing=true;$('draft').inert=true;$('save-draft').disabled=true;$('confirm').disabled=true;
    try {
      const item={...draft,dirty:false};
      delete item.baseDraftVersion;
      saved=await persistDraft(draft.baseDraftVersion,item);
      draft.baseDraftVersion=saved.version;draft.dirty=false;remember();showSaved();
      channel?.postMessage('refresh');status('草稿已保存，稍后可以继续编辑。');
    } catch(err){status(err.message,true);await refresh();}
    finally {committing=false;$('draft').inert=false;$('save-draft').disabled=false;updatePreview();}
  }
  $('save-draft').onclick=saveWorkingDraft;
  $('restore-draft').onclick=()=>{
    if(saved.draft && mayReplace()){showDraft({...structuredClone(saved.draft),baseDraftVersion:saved.version});$('description').focus();}
  };
  $('delete-draft').onclick=async()=>{
    if(!saved.draft||committing||!window.confirm('删除已保存的这份草稿？'))return;
    committing=true;
    try {
      const old=saved.draft;saved=await persistDraft(saved.version,null);
      if(draft?.id===old.id){draft.baseDraftVersion=saved.version;remember();}
      showSaved();channel?.postMessage('refresh');status('已删除保存的草稿。');
    } catch(err){status(err.message,true);await refresh();}
    finally {committing=false;updatePreview();}
  };
  async function prepareDraft(text) {
    const result=parse(text,active());
    if(result.blocked) return result;
    if(service) return api('drafts/parse',{text,proposal:result.data});
    return result;
  }
  async function createDraft(e) {
    e.preventDefault();if(!mayReplace())return;
    const text=$('expense-text').value.trim();if(text.length<2){status('请先输入一笔费用。',true);return;}
    let reviewReady=false;
    working=true;$('draft').inert=true;$('parse').disabled=true;
    $('compose').setAttribute('aria-busy','true');
    status('正在整理费用和分摊对象…');
    try {
      const result=await prepareDraft(text);
      if(result.blocked){status(result.note);return;}
      showDraft({id:id(),text,...result});
      reviewReady=true;
      status('草稿已生成，请核对后确认入账。');
    } catch(err) {
      status(err.message,true);
      const manual=parse(text,active());
      if (!manual.blocked) {
        showDraft({id:id(),text,...manual,note:'模型未完成提取。请手动核对以下本地预填字段。'});
        reviewReady=true;
      }
    } finally {
      working=false;$('draft').inert=false;$('parse').disabled=!ready;
      $('compose').removeAttribute('aria-busy');
    }
    if (reviewReady && !document.querySelector('dialog[open]')) {
      $('review-title').focus();
    }
  }
  $('compose').addEventListener('submit',createDraft);
  $('manual').addEventListener('click',()=>{
    if(!ready || !mayReplace()) return;
    status('');
    showDraft({id:id(),text:'',data:{description:'',amount:'',currency:$('currency-view').value,
      payer:null,people:[],split_mode:'',split_values:{}},note:'填写支出并选择分摊方式。',trace:['手动录入','确认前逐人核对金额']});
    $('description').focus();
  });
  $('draft').addEventListener('input',updatePreview);
  $('discard').onclick=()=>{
    if(committing || working)return;
    if($('expense-text').value===draft?.text)$('expense-text').value='';
    clearDraft();rememberCompose();status('已取消本次编辑。');
  };
  $('draft').addEventListener('submit',async e=>{
    e.preventDefault();if(!draft||!ready||committing||rateRequest)return;
    const d=readForm(), q=quote(d,members);if(!q||SplitDevice.eligibility(d,members,draft.original))return;
    d.amount=major(q.cents);const item=draft;
    if(item.entryVersion && $('expense-date') && !d.expense_date)d.expense_date=null;
    committing=true;$('draft').inert=true;$('confirm').disabled=true;$('parse').disabled=true;$('discard').disabled=true;
    try {
      if(service && item.entryVersion) await api('entries/'+item.id,{version:item.entryVersion,data:d},'PUT');
      else if(service) await api('entries',{id:item.id,data:d});
      else await SplitDevice.saveEntry(item.id,d,item.entryVersion);
      let cleanup='';
      if(saved.draft?.id===item.id && saved.version===item.baseDraftVersion) {
        try {saved=await persistDraft(item.baseDraftVersion,null);}
        catch {cleanup=' 已保存的草稿仍在，请检查后清理。';}
      }
      if($('expense-text').value===item.text)$('expense-text').value='';
      clearDraft();rememberCompose();rememberUnit(d.fx?.currency||d.currency);
      const converted=q.settlement?'，结算 '+q.settlement.currency+' '+major(q.settlement.cents):'';
      await refresh();channel?.postMessage('refresh');status((item.entryVersion?'已更新账单：':'已入账：')+d.description+'，'+d.currency+' '+d.amount+converted+'。'+cleanup);
    } catch(err){status(err.message,true);await refresh();} finally {committing=false;$('draft').inert=false;$('discard').disabled=false;$('parse').disabled=!ready;updatePreview();}
  });
  function applyDraft(dialog,result,text='') {
    if(!ready || !mayReplace()) return false;
    dialog.close();
    showDraft({id:id(),text,...result,dirty:true});
    $('description').focus({preventScroll:true});
    $('draft').scrollIntoView({block:'nearest'});
    return true;
  }

  const receiptDialog=$('receipt-dialog');
  const sampleButton=$('try-receipt-example');
  let readingReceipt=false, receiptImageURL='', receiptThumbnail='', scanVersion=0, scanController=null;
  let sampleReceipt=false;
  let editingReceipt=false;
  function rememberReceipt() {
    if(service || !intakeReady || !receiptDialog.open || !editingReceipt)return;
    const text=$('receipt-text').value;
    if(!text && !receiptThumbnail) {setTabValue('-receipt',null);return;}
    setTabValue('-receipt',JSON.stringify({draftId:draft?.id||null,text,image:receiptThumbnail,
      items:$('use-receipt-items').checked,adjustments:$('use-receipt-adjustments').checked,sample:sampleReceipt}));
  }
  function resumeIntake() {
    const text=getTabValue('-compose');if(text!==null)$('expense-text').value=text;
    intakeReady=true;rememberCompose();
    let row;
    try{row=JSON.parse(getTabValue('-receipt'));}catch{return;}
    if(!row)return;
    if(row.draftId!==(draft?.id||null) || typeof row.text!=='string' || typeof row.image!=='string') {setTabValue('-receipt',null);return;}
    if(document.querySelector('dialog[open]') && !receiptDialog.open)return;
    if(receiptDialog.open)receiptDialog.close();
    openReceipt();
    editingReceipt=true;sampleReceipt=Boolean(row.sample);
    receiptThumbnail=row.image.length<=100000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(row.image)?row.image:'';
    if(receiptThumbnail){$('receipt-preview').src=receiptThumbnail;$('receipt-preview').hidden=false;}
    $('receipt-text').value=row.text;$('use-receipt-items').checked=Boolean(row.items);
    $('use-receipt-adjustments').checked=Boolean(row.adjustments);
    $('receipt-status').textContent=row.text?'已找回此标签页的票面，请核对后填入草稿。':'已找回票面缩略图。可补写票面文字，或重新选择原图识别。';
    previewReceipt();
  }
  function stopReceiptScan() {
    scanVersion++;
    scanController?.abort();
    scanController=null;
    readingReceipt=false;
    $('cancel-receipt-scan').hidden=true;
  }
  function releaseReceiptImage() {
    if(receiptImageURL) URL.revokeObjectURL(receiptImageURL);
    receiptImageURL='';
  }
  function openReceipt() {
    const old=draft?.data.receipt, preview=$('receipt-preview');
    stopReceiptScan();releaseReceiptImage();receiptThumbnail=old?.image||'';sampleReceipt=false;editingReceipt=false;
    $('use-receipt-adjustments').checked=false;
    if(receiptThumbnail) preview.src=receiptThumbnail; else preview.removeAttribute('src');
    preview.hidden=!receiptThumbnail;
    $('receipt-text').readOnly=false;$('receipt-text').value=old?.source||'';
    $('use-receipt-items').checked=!(draft?.entryVersion||draft?.data.items?.length||draft?.data.people?.length||
      (draft?.parkedItems?.length&&!draft.parkedFromScan)||
      ['exact','ratio','percentage'].includes(draft?.data.split_mode));
    $('receipt-status').textContent='';$('receipt-status').classList.remove('error');
    $('take-photo').disabled=false;$('choose-image').disabled=false;
    $('receipt-to-draft').textContent=draft?'应用到当前账单':'填入分账草稿';
    previewReceipt();receiptDialog.showModal();
  }
  $('open-receipt').onclick=$('draft-receipt').onclick=openReceipt;
  function closeReceipt() {
    editingReceipt=false;setTabValue('-receipt',null);receiptDialog.close();
  }
  $('close-receipt').onclick=closeReceipt;
  receiptDialog.oncancel=event=>{event.preventDefault();closeReceipt();};
  receiptDialog.addEventListener('close',()=>{
    if(receiptDialog.open) return;
    stopReceiptScan();releaseReceiptImage();
    editingReceipt=false;receiptThumbnail='';$('receipt-text').value='';setTabValue('-receipt',null);
    $('receipt-preview').removeAttribute('src');
  });
  $('cancel-receipt-scan').onclick=()=>{
    stopReceiptScan();
    $('receipt-status').textContent='已停止识别。可以手动填入票面文字，或选择另一张照片。';
    previewReceipt();$('receipt-text').focus();
  };
  $('take-photo').onclick=()=>$('receipt-camera').click();
  $('choose-image').onclick=()=>$('receipt-image').click();
  function previewReceipt() {
    const text=$('receipt-text').value.trim();
    if(sampleButton) {
      sampleButton.hidden=Boolean(draft || $('expense-text').value.trim() || text || (!sampleReceipt && (receiptThumbnail || receiptImageURL)));
      sampleButton.setAttribute('aria-disabled',String(readingReceipt));
    }
    const info=SplitReceipts.details(text);
    $('receipt-evidence').hidden=!info.source;
    $('receipt-source').textContent=info.source;
    $('receipt-amount').textContent=info.amount ? [info.currency,info.amount].filter(Boolean).join(' ') : '';
    const items=info.items||[];
    $('receipt-items').hidden=!items.length;
    $('receipt-no-items').hidden=Boolean(items.length || readingReceipt || (!text && !receiptThumbnail && !receiptImageURL));
    $('receipt-manual-items').disabled=!ready||readingReceipt;
    $('receipt-item-list').replaceChildren(...items.map(item=>{
      const row=el('li');row.append(el('span',item.description),el('strong',item.amount));return row;
    }));
    const total=SplitTools.cents(info.amount), selected=$('use-receipt-items').checked;
    const subtotal=items.reduce((sum,item)=>sum+SplitTools.cents(item.amount),0);
    const gap=total-subtotal, hasGap=Boolean(selected && items.length && total && gap);
    const suggestions=info.adjustments||[], canInclude=hasGap && suggestions.length>0;
    $('receipt-gap').hidden=!hasGap;
    if(hasGap) {
      const unit=info.currency?info.currency+' ':'';
      $('receipt-gap').textContent='商品明细 '+unit+major(subtotal)+'，实付 '+unit+info.amount+'，明细'+
        (gap>0?'少 ':'多 ')+unit+major(Math.abs(gap))+'。'+(canInclude?'下列票面行可解释差额。':'请在草稿对照原票逐项补录。');
    }
    $('receipt-adjustments').hidden=!canInclude;
    if(!canInclude) $('use-receipt-adjustments').checked=false;
    $('receipt-adjustment-list').replaceChildren(...suggestions.map(item=>{
      const row=el('li');row.append(el('span',item.source),el('strong','计入 '+info.currency+' '+item.amount));return row;
    }));
    const existingItems=draft?.data.items?.length || (draft?.parkedItems?.length && !draft.parkedFromScan);
    $('receipt-item-notice').textContent=existingItems?
      '勾选后将用这份识别结果替换现有明细，并重新选择每项参与人。':'进入草稿后，逐项选择谁分摊，再核对每人的金额。';
    $('receipt-issue').textContent=text ? [info.issue,ready?'':ledgerAccessMessage].filter(Boolean).join(' ') : '';
    $('receipt-to-draft').disabled=!ready||readingReceipt||(!text&&!receiptThumbnail);
    return info;
  }
  $('receipt-text').addEventListener('input',()=>{
    editingReceipt=true;
    $('use-receipt-adjustments').checked=false;
    if(sampleReceipt && (readingReceipt || $('receipt-status').classList.contains('error'))) {
      sampleReceipt=false;receiptThumbnail='';releaseReceiptImage();
      $('receipt-preview').hidden=true;$('receipt-preview').removeAttribute('src');
      $('receipt-status').textContent='已切换到手动填写的票面文字。';
      $('receipt-status').classList.remove('error');
    }
    if(readingReceipt) {
      stopReceiptScan();
      $('receipt-status').textContent='已切换到手动核对。';
    }
    previewReceipt();rememberReceipt();
  });
  for(const control of ['use-receipt-items','use-receipt-adjustments'])$(control).addEventListener('change',()=>{
    editingReceipt=true;previewReceipt();rememberReceipt();
  });
  async function readReceipt(file, sample=false, keepUntilRead=false) {
    if(!receiptDialog.open || (sample ? readingReceipt || sampleButton.hidden : !file)) return;
    stopReceiptScan();
    const statusEl=$('receipt-status'), image=$('receipt-preview');
    if(file && (!file.size || file.size>15*1024*1024)) {
      statusEl.textContent='这张照片无法使用，请选择 15 MiB 以内的照片，或手动填入票面文字。';
      statusEl.classList.add('error');previewReceipt();return;
    }
    const version=scanVersion;
    scanController=new AbortController();
    const signal=scanController.signal;
    if(!keepUntilRead)sampleReceipt=sample;
    readingReceipt=true;$('cancel-receipt-scan').hidden=false;
    statusEl.textContent=sample?'正在打开示例小票…':'正在加载识别组件…';
    statusEl.classList.remove('error');
    previewReceipt();
    try {
      if(sample) {
        try {
          const response=await fetch('studio/itemized-receipt-example.png',{signal});
          if(!response.ok)throw Error();
          file=await response.blob();
        }catch{throw Error('示例小票暂时无法打开。可以重试或选择自己的照片。');}
      }
      if(version!==scanVersion || !receiptDialog.open)return;
      if(!keepUntilRead){
        releaseReceiptImage();
        receiptImageURL=URL.createObjectURL(file);image.src=receiptImageURL;image.hidden=false;
        editingReceipt=true;receiptThumbnail='';$('receipt-text').value='';previewReceipt();rememberReceipt();
      }
      statusEl.textContent='正在加载识别组件…';
      const {text,image:thumbnail}=await SplitReceipts.recognize(file,(percent,angle)=>{
        if(version!==scanVersion || !receiptDialog.open) return;
        statusEl.textContent=angle?'正在检查票面方向…':percent===null?'正在准备识别…':'正在识别文字 · '+percent+'%';
      },{withImage:true,checkOrientation:true,signal,onImage:preview=>{
        if(!keepUntilRead && version===scanVersion && receiptDialog.open){receiptThumbnail=preview;rememberReceipt();}
      }});
      if(version!==scanVersion || !receiptDialog.open) return;
      if(keepUntilRead){
        if(!text.trim())throw Error('新截图没有读到文字，已保留原票面。');
        releaseReceiptImage();receiptImageURL=URL.createObjectURL(file);image.src=receiptImageURL;image.hidden=false;
        editingReceipt=true;sampleReceipt=false;$('use-receipt-adjustments').checked=false;
      }
      receiptThumbnail=thumbnail;
      $('receipt-text').value=text;
      statusEl.textContent=!text?'没读到文字。可以重新拍照，或手动填写。':SplitReceipts.details(text).source?
        (sample?'示例小票已读出，请核对金额后填入草稿。':'已找到合计，请与票面核对金额和币种。'):'读到了部分文字，请对照照片补全实付或合计行。';
    } catch(err) {
      if(version!==scanVersion || !receiptDialog.open) return;
      if(!keepUntilRead && !image.naturalWidth && !receiptThumbnail) {
        image.hidden=true;image.removeAttribute('src');releaseReceiptImage();
      }
      statusEl.textContent=(err.message||'图片识别出错。')+(keepUntilRead?' 原票面仍可继续核对。':' 也可以粘贴票面文字。');
      statusEl.classList.add('error');
    } finally {
      if(version===scanVersion) {
        const moveFocus=sample && document.activeElement===sampleButton && Boolean($('receipt-text').value.trim());
        readingReceipt=false;scanController=null;$('cancel-receipt-scan').hidden=true;previewReceipt();rememberReceipt();
        if(moveFocus)($('receipt-evidence').hidden?$('receipt-text'):$('receipt-amount')).focus();
      }
    }
  }
  if(sampleButton)sampleButton.onclick=()=>readReceipt(null,true);
  Studio.onImagePaste?.($('receipt-text'),file=>{
    const say=message=>{$('receipt-status').textContent=message;};
    if(!receiptDialog.open)return;
    if(readingReceipt){say('正在识别上一张小票。等识别结束或点击「停止识别」后再粘贴。');return;}
    const hasReceipt=Boolean($('receipt-text').value.trim() || receiptThumbnail || receiptImageURL);
    if(hasReceipt && !window.confirm('识别新截图并替换当前票面？新图读出文字前会保留原内容。')){
      say('已保留当前票面。');return;
    }
    readReceipt(file,false,hasReceipt);
  },message=>{$('receipt-status').textContent=message;});
  $('receipt-image').onchange=$('receipt-camera').onchange=event=>{
    const file=event.target.files[0];event.target.value='';readReceipt(file);
  };
  function importReceipt(manualItems) {
    if(!ready||committing||working||readingReceipt)return;
    const info=previewReceipt();
    const data=draft?readForm():{payer:null,people:[],split_mode:'equal',split_values:{}};
    if(data.currency!==info.currency) delete data.fx;
    data.description=data.description||info.description;
    data.amount=info.amount;data.currency=info.currency;
    const evidence=info.source||$('receipt-text').value.trim();
    data.receipt={source:evidence.slice(0,300),amount:info.amount,currency:info.currency,image:receiptThumbnail};
    const accepted=$('use-receipt-adjustments').checked ? info.adjustments||[] : [];
    const detected=[...(info.items||[]),...accepted].map(({description,amount})=>({description,amount,people:[]}));
    const useDetected=detected.length && $('use-receipt-items').checked;
    if(useDetected || manualItems) {
      data.items=useDetected?detected:data.items||(!draft?.parkedFromScan && draft?.parkedItems)||[];
      if(!data.items.length)data.items=[{description:'',amount:'',people:[]}];
      data.people=[...new Set(data.items.flatMap(line=>line.people))];
      data.split_mode='items';data.split_values={};
    }
    const item={...(draft||{id:id(),text:''}),data,dirty:true,
      note:(sampleReceipt?'示例小票。':'')+(info.issue||(data.split_mode==='items'?'核对明细价格，并在每一项下面勾选实际参与人。':'核对票面合计、付款人与分摊名单后确认。')),
      trace:[info.source?'识别到原票行 '+data.receipt.source:'票面金额等待人工核对','按本单选定的成员和结算币种分摊']};
    if(data.split_mode!=='items' && (!item.parkedItems?.length || item.parkedFromScan)) {
      if(detected.length){item.parkedItems=detected;item.parkedFromScan=true;}
      else {delete item.parkedItems;delete item.parkedFromScan;}
    }
    closeReceipt();showDraft(item);
    (!item.entryVersion && !active().length?$('draft-members'):$('review-title')).focus({preventScroll:true});
    $('draft').scrollIntoView({block:'nearest'});
  }
  $('receipt-to-draft').onclick=()=>importReceipt(false);
  $('receipt-manual-items').onclick=()=>importReceipt(true);

  const assistantDialog=$('assistant-dialog');
  let assisting=false, languageWorker=null, pendingField=null;
  function releaseLanguageModel() {
    languageWorker?.terminate();
    languageWorker=null;
  }
  assistantDialog.addEventListener('close',()=>{if(!assisting) releaseLanguageModel();});
  async function devicePlan(question) {
    const progress=$('assistant-progress');
    progress.textContent=languageWorker?'正在理解你的问题…':'正在打开设备端中文模型，首次使用需下载约 35 MB…';
    try {
      languageWorker ||= new Worker(new URL('studio/split-language-worker.mjs',document.baseURI), {type:'module'});
      const worker=languageWorker;
      const plan=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('模型加载超时')),120000);
        worker.onmessage=({data})=>{
          clearTimeout(timer);
          if(data.plan) resolve(data.plan); else reject(Error(data.error));
        };
        worker.onerror=()=>{clearTimeout(timer);reject(Error('模型无法载入'));};
        worker.postMessage(question);
      });
      return {...plan,engine:'bge'};
    } catch {
      releaseLanguageModel();
      return {tool:'guide',message:'中文模型暂时无法加载。联网后可以再问一次，也可以点「看结算」「看草稿」或「试算价格」继续。'};
    } finally { progress.textContent=''; }
  }
  function openAssistant() {
    const context=$('assistant-context');
    context.hidden=!draft;
    if(draft) {
      const d=draft.data;
      context.textContent=['当前账单',d.description,[d.currency,d.amount].filter(Boolean).join(' '),
        d.payer?historyName(d.payer)+'垫付':'待选付款人','已选 '+d.people.length+' 人分摊'].filter(Boolean).join(' · ');
    }
    if(!assistantDialog.open) assistantDialog.showModal();
  }
  $('open-assistant').onclick=$('draft-assistant').onclick=openAssistant;
  $('close-assistant').onclick=()=>assistantDialog.close();
  for(const button of assistantDialog.querySelectorAll('[data-assistant]')) {
    button.onclick=()=>{
      $('assistant-question').value=button.dataset.assistant;
      $('assistant-form').requestSubmit();
    };
  }
  function assistantMessage(text, kind, heading) {
    const log=$('assistant-log'), row=el('div',null,'assistant-message '+kind);
    if(heading) row.append(el('small',heading));
    row.append(el('div',text));
    log.append(row);
    if(log.children.length>20) log.firstElementChild.remove();
    log.scrollTop=log.scrollHeight;
    return row;
  }
  function billChange(fields,heading) {
    const key=draft.id, current=draft.data, changes={};
    const summary=[];
    if(fields.payer) {changes.payer=fields.payer;summary.push('付款人 '+historyName(fields.payer));}
    if(current.split_mode!=='items' && fields.people?.length && fields.split_mode!==undefined) {
      Object.assign(changes,{people:fields.people,split_mode:fields.split_mode,split_values:fields.split_values||{}});
      summary.push('分摊成员 '+fields.people.map(historyName).join('、')+' · '+(labels[fields.split_mode]||'待选分摊方式'));
    }
    if(fields.amount) {
      changes.amount=fields.amount;changes.currency=fields.currency||current.currency;
      summary.push('票面金额 '+changes.currency+' '+changes.amount);
    }
    if(!current.description && fields.description) changes.description=fields.description;
    if(!Object.keys(changes).length) return {heading,text:current.split_mode==='items'?'请在各项明细下面勾选参与的人，勾好后就能试算每人应付给垫付人的金额。':'请补充谁垫付、哪些人参与分摊，或在当前账单中选择成员。'};
    return {heading,text:summary.join('\n'),actionLabel:'应用到当前账单',action:()=>{
      if(!draft||draft.id!==key||committing)return;
      const data=readForm();
      if(changes.currency && changes.currency!==data.currency) delete data.fx;
      Object.assign(data,changes);
      assistantDialog.close();showDraft({...draft,data,dirty:true,note:'已更新本单，请核对后确认。'});
      $('draft').scrollIntoView({block:'nearest'});
    }};
  }
  async function assistantReply(question) {
    const {intent,estimate,priceReply,askedCurrency}=SplitAssistant;
    if(pendingField && pendingField.id===draft?.id) {
      const name=question.trim().replace(/[。！]$/,'');
      const field=pendingField.field;pendingField=null;
      const exact=active().find(person=>person.name===name);
      if(field==='payer' && exact) return billChange({payer:exact.id},'账本工具');
      if(field==='people') {
        const people=exact?[exact]:name.split(/[、，,和与]/).map(n=>active().find(m=>m.name===n.trim()));
        if(people.every(Boolean)) {
          const ids=[...new Set(people.map(p=>p.id))];
          const mode=modeOf(draft.data);
          return billChange({people:ids,split_mode:mode,split_values:draft.data.split_values},'账本工具');
        }
      }
    }
    const asksAboutThisBill=draft?.data.split_mode==='items' && /(?:这(?:笔|张|单)|当前).*(?:给谁|给.*多少|该付|应付)|每个?人.*给.*垫付人/.test(question);
    const local=asksAboutThisBill?'quote':intent(question);
    let plan=local?{tool:local}:null;
    if(!plan && modelName) {
      try {plan=await api('assistant',{question,has_draft:Boolean(draft)});} catch {}
      if(plan?.engine!=='ollama') plan=null;
    }
    if(!plan) plan=await devicePlan(question);
    const heading=plan.engine==='ollama'?'Ollama · '+modelName:plan.engine==='bge'?'设备端 AI · BGE':'账本工具';
    if(!ready && ['draft','quote','exchange','settlement'].includes(plan.tool)) return {heading,text:ledgerAccessMessage};
    if(plan.tool==='exchange') {
      if(!draft) return {heading,text:'请先拍小票或创建账单，再选要结算的币种。每张账单都能按约定汇率或参考汇率换算。'};
      const data=readForm();
      if(!data.currency) return {heading,text:'请先核对小票，用「票面币种」标明原币，再换算。'};
      const target=SplitAssistant.exchangeTarget(question,data.currency);
      if(target && target!==(data.fx?.currency||data.currency)) {
        const key=draft.id;
        const original=target===data.currency;
        return {heading,text:original?'可以恢复按票面币种 '+target+' 分摊。':'可以按 '+target+' 结算。选好汇率后，这张账单会列出每个人应摊多少。',
          actionLabel:'用 '+target+' 结算',action:()=>{
            if(!draft||draft.id!==key||$('currency').value!==data.currency)return;
            assistantDialog.close();$('fx-currency').value=original?'':target;
            $('fx-currency').dispatchEvent(new Event('input',{bubbles:true}));$(original?'fx-currency':'fx-rate').focus();
          }};
      }
      if(!data.fx) return {heading,text:'本单使用票面币种 '+(data.currency||'（待选择）')+'。在「结算币种」中可改选人民币、澳元或美元。'};
      const converted=SplitTools.convertedCents(data.amount,data.fx.rate);
      if(converted===null) return {heading,text:'请在本单填写约定汇率，或点击「取参考汇率」，再计算每个人的金额。'};
      const q=quote(data,members), lines=q?.settlement?.shares.map(s=>historyName(s.id)+' '+data.fx.currency+' '+major(s.cents));
      return {heading,text:exchangeLabel(data)+'\n结算合计 '+data.fx.currency+' '+major(converted)+'\n'+(lines?.join('\n')||problem(data,members))};
    }
    if(plan.tool==='price') {
      const price=estimate(question);
      return {heading,text:price?priceReply(price):'请给出原价、币种和要分的人数。可以加一项折扣和一项小费，例如「120 元打 8 折，加 10% 小费，3 人均分」。'};
    }
    if(plan.tool==='settlement') {
      const currency=askedCurrency(question,$('currency-view').value);
      if(!currency) return {heading,text:'请指定这次只看哪种币种：澳元、人民币或美元。'};
      const {total,entries,transfers,payments}=summarize(records,members,currency,repayments);
      if(!entries.length&&!payments.length) return {heading,text:currency+' 暂无已入账的费用。'};
      const detail=transfers.length?transfers.map(t=>transferLine(t,currency)).join('\n'):'组内余额已结清。';
      return {heading,text:entries.length+' 笔已入账，共 '+currency+' '+major(total)+'。\n'+detail};
    }
    if(plan.tool==='quote') {
      if(!draft) return {heading,text:'请先说一笔费用或拍照创建草稿，再来看每个人怎么分。'};
      const data=readForm();
      const issue=SplitDevice.eligibility(data,members,draft.original)||problem(data,members);
      if(issue) {
        if(!data.payer || (!data.people.length && data.split_mode!=='items')) {
          const field=data.payer?'people':'payer';
          pendingField={id:draft.id,field};
          const prompt=field==='payer'?'这笔是谁垫付的？可以直接回复姓名。':'这笔由哪几位分摊？可以用顿号隔开姓名。';
          return {heading,text:prompt+'\n本组成员：'+active().map(m=>m.name).join('、')};
        }
        return {heading,text:data.split_mode==='items' && data.items.some(item=>!item.people.length)?
          '请为每一项勾选参与人，还待分配的有 '+data.items.filter(item=>!item.people.length).map(i=>i.description||'未命名明细').join('、')+'。':issue};
      }
      const q=quote(data,members), split=q.settlement||q, unit=data.fx?.currency||data.currency;
      const transfers=data.split_mode==='items'?SplitTools.billTransfers(q,data.payer).map(t=>transferLine(t,unit)):[];
      return {heading,text:'草稿预览 · '+data.description+'\n'+(data.fx?exchangeLabel(data)+'\n':'')+split.shares.map(share=>
        historyName(share.id)+'  '+unit+' '+major(share.cents)).join('\n')+
        (transfers.length?'\n本单应付给垫付人\n'+transfers.join('\n'):'')};
    }
    if(plan.tool==='draft') {
      let result;
      try { result=await prepareDraft(question); }
      catch {
        result=parse(question,active());
        result.note='模型当前不可用。'+result.note;
      }
      const {data,blocked,note}=result;
      if(blocked) return {heading,text:note};
      if(draft && !/另(?:外)?(?:记|一笔)|新建.{0,3}(?:费用|账单|一笔)/.test(question)) return billChange(data,heading);
      const summary=[data.description,data.currency,data.amount].filter(Boolean).join(' ');
      return {heading:result.engine==='ollama'?'Ollama · '+modelName:heading,
        text:[summary,note].filter(Boolean).join('\n'),result};
    }
    return {heading,text:plan.message||'可以问「谁该付款」「这笔草稿怎么分」，或试算一笔费用：120 元打 8 折，3 人均分。'};
  }
  $('assistant-form').onsubmit=async event=>{
    event.preventDefault();
    const input=$('assistant-question'), question=input.value.trim();
    if(assisting||question.length<2) return;
    assisting=true;$('send-assistant').disabled=true;$('send-assistant').textContent='处理中';
    assistantMessage(question,'user');
    input.value='';
    try {
      const {text,heading,result,action,actionLabel}=await assistantReply(question);
      const row=assistantMessage(text,'answer',heading);
      if(result) row.append(button('填入草稿','secondary',()=>applyDraft(assistantDialog,result,question)));
      if(action) row.append(button(actionLabel,'secondary',action));
    } catch {
      assistantMessage('助手暂时无法连接。仍可试算折扣、查看草稿分摊和已入账结算。','answer','账本工具');
    } finally {
      assisting=false;$('send-assistant').disabled=false;$('send-assistant').textContent='发送';
      if(!assistantDialog.open) releaseLanguageModel();
    }
  };

  let installPrompt;
  const syncInstall=()=>{$('install-app').hidden=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;};
  window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;});
  window.addEventListener('appinstalled',()=>{installPrompt=null;$('install-app').hidden=true;});
  $('close-install').onclick=()=>$('install-dialog').close();
  $('install-app').onclick=async()=>{
    if(!installPrompt){$('install-dialog').showModal();return;}
    const prompt=installPrompt;installPrompt=null;
    try {
      const choice=await prompt.prompt();
      if(choice?.outcome==='accepted') $('install-app').hidden=true;
    }
    catch { $('install-dialog').showModal(); }
  };
  syncInstall();

  function exampleText(kind) {
    const group=active().slice(0,3), n=group.length;
    if (!n) return '';
    if(n===3) {
      const [a,b,c]=group.map(m=>m.name);
      return {dinner:'晚饭共 90.00 澳元，'+a+'垫付，'+a+'、'+b+'和'+c+'三人均摊。',
        exact:'晚餐共 96 澳元，'+a+'垫付。'+a+'承担 48 澳元、'+b+'承担 30 澳元、'+c+'承担 18 澳元。',
        percentage:b+'付了 120 澳元晚餐，'+a+'占 50%、'+b+'占 30%、'+c+'占 20%。',
        shares:c+'垫了 100 元买食材，'+a+'、'+b+'、'+c+'按 2:1:1 分摊。'}[kind];
    }
    const a=group[0].name, b=group[1]?.name, who=group.map(m=>m.name).join('、');
    const rule={dinner:who+'均摊',exact:b?a+'承担 40 澳元、'+b+'承担 20 澳元':a+'承担 60 澳元',
      percentage:b?a+'占 60%、'+b+'占 40%':a+'占 100%',shares:b?who+'按 2:1 分摊':a+'承担 1 份'};
    return '晚餐共 60 澳元，'+a+'垫付，'+rule[kind]+'。';
  }
  for(const b of document.querySelectorAll('[data-example]')) b.onclick=()=>{
    const text=exampleText(b.dataset.example);
    if(!text){status('请先在成员管理中添加组员。',true);return;}
    $('expense-text').value=text;rememberCompose();$('expense-text').focus();
  };
  let editingMember=null, changingMember=false;
  function renderRoster() {
    const list=$('member-list');list.replaceChildren();
    for(const member of [...members].sort((a,b)=>Number(b.active)-Number(a.active)||a.id-b.id)) {
      const row=el('div',null,'roster-row');
      row.dataset.id=member.id;
      if(member.active===false)row.classList.add('removed');
      row.append(avatar(member.id));
      if(editingMember?.member.id===member.id) {
        const form=el('form',null,'rename-form'), input=el('input');
        input.value=editingMember.name;input.required=true;input.setAttribute('aria-label','新姓名');
        input.oninput=()=>{editingMember.name=input.value;};
        const save=el('button','保存');save.type='submit';
        form.append(input,save,button('取消','roster-link',()=>{editingMember=null;renderRoster();}));
        form.onsubmit=e=>{e.preventDefault();changeMember(editingMember.member,{name:input.value});};
        row.append(form);list.append(row);input.focus();input.select();continue;
      }
      const copy=el('span',member.name,'roster-name');
      if(member.active===false)copy.append(el('small','已移出'));
      row.append(copy,button('改名','roster-link',()=>{editingMember={member,name:member.name};renderRoster();}));
      row.append(button(member.active===false?'恢复':'移出','roster-link',()=>changeMember(member,{active:member.active===false})));
      list.append(row);
    }
  }
  async function changeMember(member,changes) {
    if(changingMember)return;
    changingMember=true;$('member-feedback').textContent='';
    try {
      if(service && member) await api('members/'+member.id,{version:member.version,...changes},'PUT');
      else if(service) await api('members',changes);
      else await SplitDevice.saveMember(member,changes);
      editingMember=null;if(!member)$('member-name').value='';
      await refresh();renderRoster();channel?.postMessage('refresh');
      $('member-feedback').textContent=member?(changes.name?'姓名已保存。':changes.active?'已恢复成员。':'已移出成员。'):'已添加成员。';
    } catch(err){$('member-feedback').textContent=err.message;await refresh();}
    finally {changingMember=false;}
  }
  let resumeDraft=null;
  $('draft-members').onclick=$('add-first-member').onclick=$('manage-members').onclick=event=>{
    resumeDraft=event.currentTarget===$('draft-members') && !active().length ? draft?.id : null;
    $('close-members').textContent=resumeDraft?'返回草稿':'×';
    $('close-members').setAttribute('aria-label',resumeDraft?'返回当前草稿':'关闭成员管理');
    editingMember=null;$('member-feedback').textContent='';renderRoster();$('member-dialog').showModal();
    if(resumeDraft)$('member-name').focus();
  };
  function closeMembers() {
    $('member-dialog').close();
    if(resumeDraft && draft?.id===resumeDraft)(active().length?$('payer'):$('draft-members')).focus();
    resumeDraft=null;
  }
  $('close-members').onclick=closeMembers;
  $('member-dialog').oncancel=event=>{event.preventDefault();closeMembers();};
  $('member-form').onsubmit=e=>{e.preventDefault();changeMember(null,{name:$('member-name').value});};
  $('currency-view').onchange=()=>{rememberUnit($('currency-view').value);renderLedger();};
  if($('ledger-search')){
    const field=$('ledger-search');
    field.oninput=()=>{ledgerPages.ledger=ledgerPages.voided=0;renderVisibleBills();};
    $('clear-ledger-search').onclick=()=>{field.value='';field.oninput();field.focus();};
    for(const area of ['ledger','voided']){
      for(const [suffix,step] of [['next',1],['prev',-1]]){
        $(area+'-'+suffix).onclick=()=>{
          ledgerPages[area]+=step;renderVisibleBills();
          $(area==='ledger'?area:'voided-list').querySelector('details > summary')?.focus();
        };
      }
    }
  }
  for (const sample of samples) {
    const {shares}=quote(sample,SplitTools.members), group=SplitTools.members;
    const label=id=>'同行人 '+(group.findIndex(m=>m.id===id)+1);
    const row=el('div',null,'sample-row');
    row.append(el('strong',sample.description+' · '+sample.currency+' '+sample.amount),
      el('small',label(sample.payer)+'垫付。'+shares.map(s=>label(s.id)+'分摊 '+major(s.cents)).join('，')+'。'),
      button('以此新建','copy-example',()=>{
        if (!ready) {status(ledgerAccessMessage,true);return;}
        const map=new Map(group.map((m,i)=>[m.id,active()[i]?.id]));
        const complete=sample.people.every(id=>map.get(id)) && map.get(sample.payer);
        openEntry({...sample,people:complete?sample.people.map(id=>map.get(id)):[],payer:complete?map.get(sample.payer):null,
          split_values:complete?Object.fromEntries(Object.entries(sample.split_values||{}).map(([id,v])=>[map.get(Number(id)),v])):{}});
      }));
    $('sample-ledger').append(row);
  }
  window.addEventListener('split-storage-blocked',()=>status('请关闭仍开着的旧版账本窗口，随后会自动打开新账本。'));
  window.addEventListener('focus',()=>{if(ready)refresh().catch(err=>status(err.message,true));});
  function openShortcut() {
    const target=location.hash==='#scan'?receiptDialog:location.hash==='#assistant'?assistantDialog:null;
    if(!target || target.open) return;
    document.querySelector('dialog[open]')?.close();
    if(target===receiptDialog) openReceipt(); else openAssistant();
  }
  window.addEventListener('hashchange',openShortcut);
  openShortcut();
  async function start() {
    $('parse').disabled=true;
    let scope=service?'api':'device';
    if(service){
      const session=await api('session?roster=personal',{});modelName=session.model;
      canChangeExpenseStatus=session.expense_status===true && Boolean($('voided-expenses'));
      $('storage-mode').textContent='服务端会话 · 单一账本';
      $('engine').textContent=modelName?'服务端模型 · '+modelName:'规则提取 · API 入账';
      if(modelName) $('assistant-engine').textContent='服务端模型 · '+modelName;
    } else {
      const book=await SplitActivities.enter();
      if(book.id!==SplitActivities.main){scope+='-'+book.id;draftKey+='-'+book.id;}
      activityUI=SplitActivities.attach(book,canLeaveActivity,leaveActivity);
    }
    currencyViewKey='split-currency-view-v1-'+scope;
    try {
      const savedUnit=(service?sessionStorage:localStorage).getItem(currencyViewKey);
      if(SplitTools.currencies.includes(savedUnit)) preferredUnit=savedUnit;
    } catch { /* A blocked preference store does not block the ledger. */ }
    if('BroadcastChannel' in window) {
      channel=new BroadcastChannel('split-studio-'+scope);
      channel.onmessage=()=>refresh().catch(err=>status(err.message,true));
    }
    await refresh();ready=true;status('');$('parse').disabled=false;$('manage-members').disabled=false;
    if(!service && $('backup-dialog').open){$('save-backup').disabled=$('pick-backup').disabled=false;backupMessage('');}
    if(!service)try {const old=JSON.parse(sessionStorage.getItem(draftKey));if(old?.id && Array.isArray(old.data?.people) && Array.isArray(old.trace))showDraft(old);}catch{}
    if(!service)resumeIntake();
    previewReceipt();
  }
  start().catch(error=>{
    ledgerAccessMessage=service?'无法打开账本会话，请重新连接后刷新。':'请允许浏览器保存此网站的数据，再刷新打开账本。';
    status(ledgerAccessMessage,true);
    if(!service && error.name==='NotFoundError') {
      ledgerAccessMessage='此活动不在当前设备。可以从原设备导出备份，在这里恢复。';status(ledgerAccessMessage,true);
      const url=new URL(location.href);url.searchParams.delete('book');url.hash='';
      const back=el('a','打开本机账本');back.href=url.href;$('split-status').append(' ',back);
    }
    previewReceipt();
  });
})();
