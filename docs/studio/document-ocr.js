'use strict';
const DocumentOCR=(()=>{
  let loading;
  function loadEngine(base) {
    if(globalThis.Tesseract) return Promise.resolve(globalThis.Tesseract);
    if(!loading) loading=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src=new URL('tesseract.min.js',base);
      script.onload=()=>resolve(globalThis.Tesseract);
      script.onerror=()=>{script.remove();loading=null;reject(Error('图片识别资源未能加载，请联网后再试。'));};
      document.head.append(script);
    });
    return loading;
  }
  function thumbnail(canvas) {
    const small=document.createElement('canvas');
    for(let side=960;side>=120;side=Math.floor(side/2)) {
      const scale=Math.min(1,side/Math.max(canvas.width,canvas.height));
      small.width=Math.max(1,Math.round(canvas.width*scale));
      small.height=Math.max(1,Math.round(canvas.height*scale));
      small.getContext('2d').drawImage(canvas,0,0,small.width,small.height);
      const image=small.toDataURL('image/jpeg',0.76);
      if(image.length<=100000 && image.startsWith('data:image/jpeg;base64,')) return image;
    }
    return '';
  }
  function turnPage(canvas, degrees) {
    if(!degrees) return canvas;
    const rotated=document.createElement('canvas');
    const sideways=degrees%180!==0;
    rotated.width=sideways?canvas.height:canvas.width;
    rotated.height=sideways?canvas.width:canvas.height;
    const context=rotated.getContext('2d');
    context.translate(rotated.width/2,rotated.height/2);
    context.rotate(degrees*Math.PI/180);
    context.drawImage(canvas,-canvas.width/2,-canvas.height/2);
    return rotated;
  }
  async function recognize(file, onProgress, {withImage=false, onImage, checkOrientation=false, acceptsText, signal}={}) {
    if(!file.size || file.size>15*1024*1024) throw Error('请选择一张 15 MiB 以内的图片。');
    signal?.throwIfAborted();
    const source=URL.createObjectURL(file);
    let worker, rejectTask, ended=false;
    const failed=new Promise((_,reject)=>{rejectTask=reject;});
    // The worker API can still be initializing when the receipt is cancelled.
    // If it becomes ready afterwards, terminate it before dispatching any image.
    const cancel=()=>rejectTask(new DOMException('已取消识别。','AbortError'));
    signal?.addEventListener('abort',cancel,{once:true});
    failed.catch(()=>{});
    try {
      const image=new Image();
      image.src=source;
      try { await Promise.race([image.decode(),failed]); }
      catch { signal?.throwIfAborted();throw Error('图片无法读取，请换成 JPG、PNG 或 WebP。'); }
      const scale=Math.min(1,2200/Math.max(image.naturalWidth,image.naturalHeight));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      const ctx=canvas.getContext('2d',{alpha:false});
      ctx.fillStyle='#fff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const preview=withImage?thumbnail(canvas):'';
      if(withImage) onImage?.(preview);
      const base=new URL('studio/vendor/ocr/',document.baseURI);
      const engine=await Promise.race([loadEngine(base),failed]);
      let angle=0;
      const resourcesError=()=>Error('图片识别资源加载失败，请联网重试。');
      const start=engine.createWorker(['eng','chi_sim'],1,{
        workerPath:new URL('worker.min.js',base).href,
        corePath:new URL('tesseract-core-lstm.wasm.js',base).href,
        langPath:base.href.slice(0,-1),
        workerBlobURL:false,
        // The service worker already caches both language files for offline use.
        cacheMethod:'none',
        logger:message=>{
          if(!ended && !signal?.aborted) onProgress?.(message.status==='recognizing text'?Math.round(message.progress*100):null,angle);
        },
        errorHandler:()=>rejectTask(worker?Error('图片识别中断，请换张清晰照片重试。'):resourcesError()),
      }).then(async instance=>{
        if(ended || signal?.aborted) {
          await instance.terminate();
          throw new DOMException('已取消识别。','AbortError');
        }
        return instance;
      },()=>{throw resourcesError();});
      worker=await Promise.race([start,failed]);
      let best=null;
      for(const degrees of checkOrientation?[0,90,270,180]:[0]) {
        angle=degrees;
        const current=turnPage(canvas,degrees);
        const {data}=await Promise.race([worker.recognize(current),failed]);
        const text=data.text.trim();
        const confidence=Number(data.confidence)||0;
        const hasTotal=checkOrientation && Boolean(acceptsText?.(text));
        // Prefer an actual labelled total. Otherwise retain the most confidently read original text.
        if(!best || hasTotal || (text && confidence>best.confidence)) best={text,confidence,canvas:current};
        if(!checkOrientation || hasTotal || (!degrees && text && confidence>=80)) break;
      }
      return withImage ? {text:best.text,image:best.canvas===canvas?preview:thumbnail(best.canvas)} : best.text;
    } finally {
      ended=true;
      signal?.removeEventListener('abort',cancel);
      URL.revokeObjectURL(source);
      if(worker) await worker.terminate();
    }
  }
  return {recognize};
})();
