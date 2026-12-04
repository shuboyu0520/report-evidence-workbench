// OCR is a deliberate, single-page operation. No recognized text is inserted into report indexes.
async function pageImage(getPage, number, signal) {
  const page=await getPage(number);
  let task,canvas;
  const stop=()=>task?.cancel();
  try {
    signal.throwIfAborted();
    const base=page.getViewport({scale:1});
    const scale=Math.min(2.5,2200/Math.max(base.width,base.height),Math.sqrt(4_000_000/(base.width*base.height)));
    const viewport=page.getViewport({scale});
    canvas=document.createElement('canvas');
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    signal.addEventListener('abort',stop,{once:true});
    task=page.render({viewport,canvasContext:canvas.getContext('2d'),background:'#ffffff'});
    await task.promise;
    signal.throwIfAborted();
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.94));
    if (!blob) throw Error('无法读取本页图像，可直接手工输入。');
    return blob;
  } finally {
    signal.removeEventListener('abort',stop);
    if (canvas) {canvas.width=0;canvas.height=0;}
    page.cleanup();
  }
}

export function attachScanReview(dialog,getPage,bindQuote) {
  const area=document.createElement('section');
  area.className='scan-review';
  area.setAttribute('aria-label','图像页摘录');
  area.innerHTML='<div class="scan-actions"><strong></strong><button type="button" data-scan="recognize">识别本页文字</button><button type="button" data-scan="stop" hidden>停止识别</button></div>'+
    '<label>对照原页校对或手工输入<textarea data-scan="draft" rows="2" maxlength="2000"></textarea></label>'+
    '<div class="scan-actions"><button type="button" data-scan="save" disabled>摘录到待核对</button><span role="status" data-scan="status"></span></div>';
  dialog.querySelector('.source-body').before(area);
  const node=n=>area.querySelector('[data-scan="'+n+'"]');
  const draft=node('draft'), save=node('save'), status=node('status'), recognize=node('recognize'), stop=node('stop');
  const drafts=new Map();
  let page=0, method='manual', controller, unbind;
  function binding() {
    unbind?.();unbind=null;
    save.disabled=true;
    const quote=draft.value.trim();
    if (quote) unbind=bindQuote(save,{page,quote,method},'',status);
    // OCR always requires an explicit save after the user has checked the draft.
  }
  draft.oninput=()=>{
    status.textContent='';
    if (!draft.value.trim()) method='manual';
    drafts.set(page,{text:draft.value,method});
    binding();
    recognize.disabled=Boolean(controller || draft.value.trim());
  };
  recognize.onclick=async()=>{
    if (controller || draft.value.trim() || !page) return;
    const number=page;
    const task=new AbortController();controller=task;
    const {signal}=task;
    recognize.disabled=true;
    stop.hidden=false;
    draft.readOnly=true;
    status.textContent='正在读取这一页的图像…';
    try {
      const image=await pageImage(getPage,number,signal);
      signal.throwIfAborted();
      const text=await DocumentOCR.recognize(image,percent=>{
        if (!signal.aborted) status.textContent=percent===null?'正在加载本机识别资源…':'正在识别本页 '+percent+'%…';
      },{signal});
      signal.throwIfAborted();
      if (!dialog.open || page!==number) return;
      method=text.trim()?'ocr':'manual';
      draft.value=text.slice(0,draft.maxLength);
      drafts.set(page,{text:draft.value,method});
      binding();
      status.textContent=text.trim()?(text.length>draft.maxLength?'已保留前 2,000 字，请仅保留所需内容并核对金额、符号和单位。':'请对照原页核对金额、正负号和单位，再保存摘录。'):'没有识别出文字，可对照图像手工输入。';
      draft.focus({preventScroll:true});
    } catch(error) {
      if (controller===task && dialog.open) status.textContent=signal.aborted?'已停止识别，可手工输入。':'本页识别未完成。可对照图像手工输入，或稍后重试。';
    } finally {
      if (controller===task) {
        controller=null;stop.hidden=true;draft.readOnly=false;recognize.disabled=Boolean(draft.value.trim());
      }
    }
  };
  stop.onclick=()=>controller?.abort();
  function setPage(number,enabled) {
    if (page===number && area.hidden===!enabled) return;
    controller?.abort();controller=null;
    page=number;area.hidden=!enabled;stop.hidden=true;draft.readOnly=false;
    unbind?.();unbind=null;save.disabled=true;status.textContent='';
    if (!enabled) return;
    const previous=drafts.get(page);
    method=previous?.method||'manual';draft.value=previous?.text||'';
    area.querySelector('strong').textContent='第 '+page+' 页 · 图像摘录';
    recognize.disabled=Boolean(draft.value.trim());
    binding();
  }
  return {setPage,close(){controller?.abort();controller=null;unbind?.();drafts.clear();}};
}
