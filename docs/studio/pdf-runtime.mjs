let attempt=0;
let warmAfterOpening=false;
function unavailable() {
  attempt++;
  const error=new Error('PDF 阅读组件尚未就绪。请联网后再点一次查找答案，或改用 TXT 文本。');
  error.code='PDF_RUNTIME_UNAVAILABLE';
  return error;
}
export async function pdfEngine() {
  const main=new URL('./vendor/pdf.min.mjs',import.meta.url);
  const worker=new URL('./vendor/pdf.worker.min.mjs',import.meta.url);
  if(attempt) {main.search='retry='+attempt;worker.search=main.search;}
  let engine;
  try {engine=await import(main.href);}catch{throw unavailable();}
  engine.GlobalWorkerOptions.workerSrc=worker.href;
  warmAfterOpening ||= Boolean(navigator.serviceWorker && !navigator.serviceWorker.controller);
  return engine;
}
export async function openedPDF(task) {
  let doc;
  try { doc=await task.promise; }
  catch(error) {
    if(/fake worker|loading.*module|import.*module|module.*import|worker.*network/i.test(String(error?.message)))throw unavailable();
    throw error;
  }
  if(warmAfterOpening) {
    warmAfterOpening=false;
    navigator.serviceWorker?.ready.then(registration=>registration.active?.postMessage('cache-used-pdf-runtime')).catch(()=>{});
  }
  return doc;
}
