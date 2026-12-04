'use strict';
// Only the selected member's items, their payers and their settlement counterparties are disclosed.
function personalStatement(records,members,id,nameOf,repayments=[],currencies=SplitTools.currencies) {
  const {quote,summarize,modeOf,major}=SplitTools;
  const money=(unit,cents)=>unit+' '+major(cents);
  function ruleLabel(entry,mode) {
    switch(mode) {
      case 'equal': return '整单 '+entry.people.length+' 人均分';
      case 'exact': return '指定金额';
      case 'percentage': return '约定 '+entry.split_values[id]+'%';
      case 'ratio': return '你的份数 '+entry.split_values[id]+' / '+Object.values(entry.split_values).reduce((sum,v)=>sum+Number(v),0);
      case 'items': return '已选明细合计';
    }
  }
  let hasRounding=false;
  function ownShare(allocation,unit) {
    const share=allocation.shares.find(s=>s.id===id);
    let value=money(unit,share?.cents??0);
    if(allocation.rounding?.fractional.includes(id)) {
      hasRounding=true;
      if(allocation.rounding.extra.includes(id)) value+='（含尾差 '+money(unit,allocation.cents<0?-1:1)+'）';
    }
    return value;
  }
  const sections=[];
  for(const unit of currencies) {
    const {entries,balances,transfers,payments}=summarize(records,members,unit,repayments);
    const related=entries.filter(({entry})=>entry.payer===id || entry.people.includes(id));
    const personalPayments=payments.filter(p=>p.from===id || p.to===id);
    if(!related.length && !personalPayments.length)continue;
    const balance=balances[id];
    const net=balance===0?'收付相抵，无需转账':(balance>0?'应收 ':'应付 ')+money(unit,Math.abs(balance));
    const lines=[unit+' 结算 · '+related.length+' 笔相关费用','组内净额　'+net];
    for(const p of personalPayments) {
      lines.push('已登记线下还款　'+(p.from===id?'你已付给 '+nameOf(p.to):nameOf(p.from)+' 已付给你')+'　'+money(unit,p.cents));
    }
    for(const t of transfers.filter(t=>t.from===id || t.to===id)) {
      lines.push(t.from===id?'建议付给 '+nameOf(t.to)+'　'+money(unit,t.cents):
        '建议由 '+nameOf(t.from)+' 付给你　'+money(unit,t.cents));
    }
    for(const {entry,allocation} of related) {
      const original=quote(entry,members,true);
      const mode=modeOf(entry), paid=entry.payer===id, participated=entry.people.includes(id);
      // A receipt title may name food bought only by other members. Its date and the member's own rows identify it here.
      const date=entry.created && new Date(entry.created);
      const dated=entry.expense_date?'消费 '+entry.expense_date+'　':
        date && Number.isFinite(date.getTime())?'入账 '+date.toLocaleDateString('zh-CN')+'　':'';
      lines.push('',dated+(mode==='items'?'逐项小票':entry.description));
      if(paid) {
        const originalPaid=money(entry.currency,original.cents);
        lines.push('你垫付 '+originalPaid+(entry.fx?'，计入垫付 '+money(unit,allocation.cents):''));
      } else {
        lines.push(nameOf(entry.payer)+'垫付');
      }
      if(!participated)lines.push('你只垫付，个人应摊 '+money(unit,0));
      else {
        if(mode==='items') {
          original.itemShares.forEach((row,i)=>{
            if(!entry.items[i].people.includes(id))return;
            lines.push('· '+entry.items[i].description+'　'+entry.items[i].people.length+' 人均分，你分摊 '+ownShare(row,entry.currency));
          });
        }
        lines.push(ruleLabel(entry,mode)+'　你的份额 '+ownShare(original,entry.currency));
      }
      if(entry.fx) {
        lines.push('已锁定汇率　1 '+entry.currency+' = '+entry.fx.rate+' '+unit+(entry.fx.date?'（'+entry.fx.date+'）':''));
        if(participated)lines.push('整单换算后分摊　你的结算份额 '+ownShare(original.settlement,unit));
      }
    }
    sections.push(lines.join('\n'));
  }
  if(!sections.length)return '';
  const footer=['建议转账按本币种全部费用和已登记还款抵消后计算，收款人可能与单笔垫付人不同。实际转账请自行确认。'];
  if(hasRounding)footer.unshift('不足一分的部分按余数从大到小分配，余数相同时按成员编号从小到大分配。');
  return [nameOf(id)+'的个人对账单',...sections,footer.join('\n')].join('\n\n');
}
