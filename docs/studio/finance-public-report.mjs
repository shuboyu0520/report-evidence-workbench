export async function readPublicFiling(filing,signal) {
  const response = await fetch(filing.url,{credentials:'omit',referrerPolicy:'no-referrer',signal,cache:'default'});
  if (!response.ok || !response.body) throw Error('无法读取发行人的 PDF。');
  // Both the byte count and SHA-256 identify the reviewed edition, even if the issuer replaces its URL.
  const parts = [];
  let total = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > filing.size) {
        await reader.cancel();
        throw Error('发行人提供的文件版本已有变化。');
      }
      parts.push(value);
    }
  } finally {reader.releaseLock();}
  signal.throwIfAborted();
  if (total !== filing.size) throw Error('公开年报不完整或版本已变化。');
  const file = new File(parts,filing.fileName,{type:'application/pdf'});
  const {fingerprint} = await import('./finance-original.mjs');
  const identity = await fingerprint(file);
  signal.throwIfAborted();
  if (identity?.sha256 !== filing.sha256) throw Error('无法确认这份文件与所选年报一致。');
  return {file,identity};
}
