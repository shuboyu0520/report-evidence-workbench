'use strict';

function setupRepayments({nameOf,newId,changed}) {
  const {byId:$,el}=Studio;
  const dialog=$('repayment-dialog'), select=$('repayment-pair'), amount=$('repayment-amount');
  const form=$('repayment-form'), status=$('repayment-status');
  let current=null, revision=null, requestId=null, busy=false, visibleCount=12;
  const money=(unit,cents)=>unit+' '+SplitTools.major(cents);
  const time=value=>new Date(value).toLocaleString('zh-CN',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});

  function selectPair() {
    const suggestion=current.transfers[Number(select.value)];
    if(!suggestion)return;
    requestId=newId();
    amount.value=SplitTools.major(suggestion.cents);
    $('repayment-limit').textContent='最多 '+money(current.currency,suggestion.cents)+'，可登记部分还款。';
    amount.setCustomValidity('');
  }
  function resetForm() {
    const {currency,transfers}=current;
    revision=current.revision;
    $('review-repayment').hidden=true;
    $('review-repayment').textContent='查看最新待还金额';
    select.replaceChildren(...transfers.map((t,i)=>new Option(nameOf(t.from)+' → '+nameOf(t.to),String(i))));
    form.hidden=!transfers.length;
    $('repayment-unit').textContent='实际已还金额（'+currency+'）';
    selectPair();
  }
  function renderHistory() {
    const {currency,history}=current, list=$('repayment-history');
    $('repayment-history-title').textContent=currency+' 还款记录';
    list.replaceChildren();
    if(!history.length)list.append(el('li','尚无还款记录。','hint'));
    for(const p of history.slice(0,visibleCount)) {
      const item=el('li'),copy=el('div'),detail=el('small');
      copy.append(el('strong',nameOf(p.from)+' → '+nameOf(p.to)+'　'+money(currency,p.cents)),detail);
      detail.textContent=time(p.created)+' 登记'+(p.voidedAt?' · '+time(p.voidedAt)+' 已撤销':'');
      item.append(copy);
      if(!p.voidedAt) {
        const undo=el('button','撤销');undo.type='button';undo.disabled=busy;
        undo.setAttribute('aria-label','撤销 '+nameOf(p.from)+' 付给 '+nameOf(p.to)+' 的 '+money(currency,p.cents)+' 还款');
        undo.onclick=async()=>{
          if(busy || !window.confirm('撤销这笔 '+money(currency,p.cents)+' 的登记？待还金额将重新计算。'))return;
          busy=true;form.inert=true;undo.disabled=true;
          try {
            await SplitDevice.voidRepayment(p.id);
            await changed();resetForm();status.textContent='已撤销登记，剩余待还金额已更新。';
          } catch(error) {await changed();status.textContent=error.message;}
          finally {busy=false;form.inert=false;renderHistory();$('close-repayments').focus();}
        };
        item.append(undo);
      }
      list.append(item);
    }
    if(history.length>visibleCount){
      const row=el('li'),more=el('button','查看更早记录');more.type='button';
      more.onclick=()=>{visibleCount+=12;renderHistory();};row.append(more);list.append(row);
    }
  }
  function update(currency,transfers,payments,entries,members) {
    const history=payments.filter(p=>p.currency===currency).sort((a,b)=>b.created.localeCompare(a.created)||b.id.localeCompare(a.id));
    current={currency,transfers,history,revision:SplitDevice.repaymentState(entries,payments,currency,members)};
    $('open-repayments').hidden=!transfers.length&&!history.length;
    $('open-repayments').textContent=history.length?'还款记录 · '+history.length:'登记线下还款';
    if(dialog.open) {
      renderHistory();
      if(revision!==current.revision&&!busy) {
        form.hidden=true;$('review-repayment').hidden=false;$('review-repayment').textContent='查看最新待还金额';
        status.textContent='账本已有变更，请先查看最新待还金额。';
      }
    }
  }
  $('open-repayments').onclick=()=>{
    if(!current)return;
    visibleCount=12;resetForm();renderHistory();status.textContent='';dialog.showModal();
  };
  $('close-repayments').onclick=()=>{if(!busy)dialog.close();};
  dialog.oncancel=event=>{if(busy)event.preventDefault();};
  $('review-repayment').onclick=()=>{resetForm();status.textContent='已显示最新金额。';(form.hidden?$('close-repayments'):select).focus();};
  select.onchange=selectPair;
  amount.oninput=()=>amount.setCustomValidity('');
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy || form.hidden || revision!==current.revision)return;
    const t=current.transfers[Number(select.value)];
    const digits=/^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(amount.value.trim());
    const cents=digits?Number(digits[1])*100+Number((digits[2]||'').padEnd(2,'0')):0;
    if(!t || !Number.isSafeInteger(cents) || cents<1 || cents>t.cents) {
      amount.setCustomValidity('填写大于零且不超过待还金额的数字，最多精确到分。');amount.reportValidity();return;
    }
    busy=true;form.inert=true;
    try {
      await SplitDevice.recordRepayment(requestId,t.from,t.to,current.currency,cents,revision);
      await changed();resetForm();
      // A second tap on the confirmation must never post the next person's payment.
      form.hidden=true;
      if(current.transfers.length) {
        $('review-repayment').textContent='继续登记另一笔';$('review-repayment').hidden=false;
      }
      status.textContent='已登记 '+money(current.currency,cents)+' 的线下还款。';
      $('close-repayments').focus();
    } catch(error) {
      await changed();
      if(revision!==current.revision){form.hidden=true;$('review-repayment').hidden=false;$('review-repayment').focus();}
      status.textContent=error.message;
    } finally {busy=false;form.inert=false;renderHistory();}
  };
  return {update};
}
