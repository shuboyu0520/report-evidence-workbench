'use strict';

// The renderer receives the already scoped statement text. It cannot read a ledger, a receipt or member data.
function setupStatementImages() {
  const {byId:$}=Studio;
  const panel=$('statement-image-panel'),trigger=$('preview-statement-image'),preview=$('statement-image');
  const width=420, left=24, bodyWidth=372, maxHeight=640, footer=48, scale=2;
  const palette={ink:'#162f26',green:'#21573f',muted:'#465c50',cream:'#fbfaf4',rule:'#b9c8ba'};
  const font=(size,bold=false)=>(bold?'650 ':'400 ')+size+'px "Segoe UI","Microsoft YaHei","PingFang SC",sans-serif';
  const body={size:16,step:25}, muted={size:14,step:22,color:palette.muted};
  const heading={size:17,step:26,bold:true}, amount={size:19,step:29,bold:true,color:palette.green};
  const balance={size:21,step:39,bold:true,color:palette.green,inset:9};
  const glyphs=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null;
  let source=null,pages=[],page=0,url=null,generation=0;

  function wrap(ctx,text,style) {
    ctx.font=font(style.size,style.bold);
    const output=[];
    let line='';
    const fits=s=>ctx.measureText(s).width<=bodyWidth-2*(style.inset||0);
    const flush=()=>{if(line.trim())output.push(line.trimEnd());line='';};
    const words=text.split(/([-+]?\d+(?:[.,]\d+)*|[A-Za-z]+|\s+)/);
    for(const word of words.filter(Boolean)) {
      const pieces=/^[+-]?\d|^[A-Za-z]|^\s/.test(word)?[word]:
        (glyphs?Array.from(glyphs.segment(word),part=>part.segment):Array.from(word));
      for(const piece of pieces) {
        if(!line && !piece.trim())continue;
        if(fits(line+piece)) {line+=piece;continue;}
        flush();
        if(fits(piece)){line=piece.trimStart();continue;}
        for(const char of Array.from(piece)){
          if(!fits(line+char))flush();line+=char;
        }
      }
    }
    flush();return output;
  }
  function styleOf(line) {
    if(/^组内净额/.test(line))return balance;
    if(/^[A-Z]{3} 结算|^费用明细$|^\d{4}[/年-]/.test(line))return heading;
    if(/ → |应收与应付已抵消/.test(line))return amount;
    if(/^(金额根据|建议转账按|不足一分|已锁定汇率|剩余金额已扣除)/.test(line))return muted;
    return body;
  }
  async function prepare(ticket) {
    const ctx=document.createElement('canvas').getContext('2d');
    if(!ctx)throw Error('此浏览器无法绘制图片，可保存文本。');
    const [title,...lines]=source.text.split('\n');
    const titleStyle={size:24,bold:true,step:32};
    const titles=wrap(ctx,title,titleStyle);
    const start=66+titles.length*titleStyle.step+22;
    let rows=[],y=start;
    const result=[];
    const endPage=()=>{result.push({titles,rows,height:Math.max(230,y+footer)});rows=[];y=start;};
    for(const [index,raw] of lines.entries()) {
      if(index && index%80===0) {
        await new Promise(resolve=>setTimeout(resolve,0));
        if(ticket!==generation)return null;
      }
      if(!raw.trim()) {if(rows.length)y+=9;continue;}
      const style=styleOf(raw);
      for(const line of wrap(ctx,raw,style)) {
        if(rows.length && y+style.step>maxHeight-footer)endPage();
        rows.push({line,y,style});y+=style.step;
      }
    }
    if(rows.length)endPage();
    return result;
  }
  async function draw(index) {
    const frame=pages[index],canvas=document.createElement('canvas');
    canvas.width=width*scale;canvas.height=frame.height*scale;
    const ctx=canvas.getContext('2d');ctx.scale(scale,scale);ctx.textBaseline='top';
    ctx.fillStyle=palette.cream;ctx.fillRect(0,0,width,frame.height);
    ctx.fillStyle=palette.green;ctx.fillRect(0,0,width,6);
    ctx.font=font(13,true);ctx.fillText('SplitAgent',left,24);
    ctx.textAlign='right';ctx.fillText(source.unit+'  /  '+(source.recipient==='group'?'全组':'个人'),width-left,24);
    ctx.textAlign='left';ctx.font=font(24,true);ctx.fillStyle=palette.ink;
    frame.titles.forEach((t,i)=>ctx.fillText(t,left,55+32*i));
    const rule=y=>{ctx.fillStyle=palette.rule;ctx.fillRect(left,y,bodyWidth,1);};
    rule(59+32*frame.titles.length);
    for(const {line,y,style} of frame.rows) {
      if(style.inset){ctx.fillStyle='#e7efe4';ctx.fillRect(left,y,bodyWidth,style.step-3);}
      ctx.font=font(style.size,style.bold);ctx.fillStyle=style.color||palette.ink;
      ctx.fillText(line,left+(style.inset||0),y+(style.inset?4:0));
    }
    rule(frame.height-35);
    ctx.font=font(12);ctx.fillStyle=palette.muted;ctx.fillText('线下对账',left,frame.height-24);
    ctx.textAlign='right';ctx.fillText('第 '+(index+1)+' / '+pages.length+' 张',width-left,frame.height-24);
    return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('PNG 生成失败，可保存文本。')),'image/png'));
  }
  function release() {
    preview.removeAttribute('src');preview.hidden=true;
    const link=$('save-statement-image');link.removeAttribute('href');link.hidden=true;
    if(url)URL.revokeObjectURL(url);url=null;
  }
  function close() {
    ++generation;release();pages=[];page=0;panel.hidden=true;trigger.setAttribute('aria-expanded','false');
  }
  async function display(index) {
    const ticket=++generation;release();page=index;
    const many=pages.length>1,caption='第 '+(index+1)+' / '+pages.length+' 张';
    $('statement-image-pages').hidden=!many;$('print-statement-images').hidden=!many;
    $('statement-image-page').textContent=caption;
    $('statement-image-prev').disabled=index===0;$('statement-image-next').disabled=index+1===pages.length;
    $('statement-image-note').textContent='正在生成图片…';
    try {
      const blob=await draw(index);if(ticket!==generation)return;
      url=URL.createObjectURL(blob);preview.src=url;preview.hidden=false;
      preview.alt=pages[index].titles.join('')+'，'+source.unit+'，'+caption;
      const link=$('save-statement-image');
      link.href=url;link.hidden=false;link.download='SplitAgent-'+(source.recipient==='group'?'全组':'个人')+'-'+source.unit+
        (many?'-'+String(index+1).padStart(String(pages.length).length,'0')+'-of-'+pages.length:'')+'.png';
      link.textContent=many?'保存第 '+(index+1)+' 张 PNG':'保存 PNG';
      $('statement-image-note').textContent=(many?'共 '+pages.length+' 张，逐张保存或打印全文。':'')+'手机也可长按图片保存。';
    } catch {if(ticket===generation)$('statement-image-note').textContent='此浏览器无法生成图片，可用上方的复制清单或保存文本。';}
  }
  function printAll() {
    const child=window.open('','_blank');
    if(!child){$('statement-image-note').textContent='浏览器未打开打印页。可逐张保存图片，或保存文本。';return;}
    child.opener=null;
    const doc=child.document;doc.title=source.unit+' 对账清单';
    const style=doc.createElement('style');
    style.textContent='@page{margin:16mm}body{max-width:46rem;margin:auto;color:#172e25;font:12pt/1.55 system-ui,sans-serif}main{white-space:pre-wrap;overflow-wrap:anywhere}';
    doc.head.append(style);
    const main=doc.createElement('main');main.textContent=source.text;doc.body.append(main);
    child.focus();child.print();
  }
  trigger.onclick=async()=>{
    if(!panel.hidden){close();return;}
    if(!source?.text)return;
    panel.hidden=false;trigger.setAttribute('aria-expanded','true');const ticket=++generation;
    $('statement-image-pages').hidden=true;$('print-statement-images').hidden=true;
    $('statement-image-note').textContent='正在排版…';
    try {
      const prepared=await prepare(ticket);
      if(ticket!==generation || !prepared)return;
      pages=prepared;await display(0);
    } catch {if(ticket===generation)$('statement-image-note').textContent='此浏览器无法绘制清单，可保存文本。';}
  };
  $('statement-image-prev').onclick=()=>{if(page>0)display(page-1);};
  $('statement-image-next').onclick=()=>{if(page+1<pages.length)display(page+1);};
  $('print-statement-images').onclick=printAll;
  function setSource(unit,recipient,text) {
    if(source?.unit===unit && source.recipient===recipient && source.text===text)return;
    close();source={unit,recipient,text};
    trigger.disabled=!text;
    trigger.textContent=text?'分享图片 · '+unit:unit+' 暂无分享图';
  }
  return {setSource,close};
}
