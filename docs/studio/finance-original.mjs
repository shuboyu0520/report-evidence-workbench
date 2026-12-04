const maxBytes = 32 * 1024 * 1024;

export async function fingerprint(file, bytes) {
  if (!file || file.size < 1 || file.size > maxBytes || !globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256',bytes || await file.arrayBuffer());
  const sha256 = Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
  return {sha256,size:file.size,kind:/\.pdf$/i.test(file.name) ? 'pdf' : 'txt'};
}

export async function reopenOriginal(file,record,page,trigger) {
  const expected = record.original;
  if (!expected || file.size !== expected.size) throw Error('文件和保存摘录时的原件不同，请选择当时的 PDF 或 TXT。');
  const checked = await fingerprint(file);
  if (!checked || checked.sha256 !== expected.sha256) throw Error('文件内容与原件不一致。请重新选择当时保存摘录所用的文件。');
  const quotes = record.citations.filter(c=>c.page===page).map(c=>c.quote);
  if (!trigger.isConnected || document.querySelector('#source-viewer[open]')) return;
  const {openSourcePage} = await import('./source-page-viewer.mjs');
  if (!trigger.isConnected || document.querySelector('#source-viewer[open]')) return;
  // The byte check allows a renamed file. The viewer needs the original format to choose its reader.
  const formatName = 'original.'+expected.kind;
  const source = file.name.toLowerCase().endsWith('.'+expected.kind) ? file : new File([file],formatName,{type:file.type});
  const url = URL.createObjectURL(source);
  try {
    openSourcePage({file:source,name:file.name,url},page,quotes);
    const dialog = document.querySelector('#source-viewer[open]');
    if (dialog) dialog.addEventListener('close',()=>URL.revokeObjectURL(url),{once:true});
    else URL.revokeObjectURL(url);
  } catch(error) { URL.revokeObjectURL(url); throw error; }
}
