// BOM is added by the download action. Treat excerpts and user input as spreadsheet text.
function cell(input, verifiedNumber = false) {
  let value = String(input ?? '');
  if (verifiedNumber && /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) {
    const plain = value.replaceAll(',', '');
    // Spreadsheets round larger numbers to 15 significant digits.
    value = plain.replace(/[-.]/g,'').length <= 15 ? plain : "'" + plain;
  } else if (/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u.test(value) || /^[\t\r\n]/.test(value)) {
    value = "'" + value;
  }
  return '"' + value.replaceAll('"','""') + '"';
}

export function notebookCSV(entries) {
  const labels = ['资料','问题','查证状态','数值所属期间','指标','数值','单位','币种','答复或历史摘录','引用页','原文引用','公开出处',
    '同比基期','基期原表值','同比本期','本期原表值','差额（本期减基期）','同比变动率（%）','公式与说明','选题公告','选题公告链接',
    '经营活动现金净额','购买固定资产现金流（原表符号）','所选口径计算值','原件 SHA-256','人工复核结论','核对说明','人工复核时间（UTC）','记录来源'];
  const rows = [labels.map(v=>cell(v)).join(',')];
  for (const item of entries) {
    const fact = item.fact || {}, comp = item.comparison || {}, calc = item.calculation || {}, citations = item.citations || [];
    const pages = [...new Set(citations.map(c=>c.page).filter(p=>Number.isInteger(p) && p>0))];
    const links = [...new Set(citations.map(c=>c.url).filter(Boolean))];
    const fields = [item.source,item.question,item.status,fact.period ?? calc.period,fact.metric ?? comp.metric ?? calc.metric,fact.value,
      fact.unit ?? comp.unit ?? calc.unit,fact.currency ?? comp.currency ?? calc.currency,item.answer ?? item.note,pages.join('、'),citations.map(c=>c.quote).join('\n\n'),links.join('\n'),
      comp.base?.period,comp.base?.value,comp.current?.period,comp.current?.value,comp.delta,comp.percent,
      [comp.formula,comp.reason,calc.formula].filter(Boolean).join('。'),item.lead?.title,item.lead?.url,
      calc.operating,calc.purchases,calc.value,item.original?.sha256,item.review?.outcome,item.review?.comment,item.review?.updatedAt,item.imported?'从备份导入':''];
    rows.push(fields.map((v,i)=>cell(v,[5,13,15,16,17,21,22,23].includes(i))).join(','));
  }
  return rows.join('\r\n') + '\r\n';
}
