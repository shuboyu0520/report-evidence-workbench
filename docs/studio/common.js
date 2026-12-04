'use strict';

window.Studio = (() => {
  const service = document.querySelector('meta[name="studio-runtime"]').content === 'service';
  const byId = id => document.getElementById(id);
  function el(tag, text, cls) {
    const value = document.createElement(tag);
    if (text != null) value.textContent = text;
    if (cls) value.className = cls;
    return value;
  }
  async function api(path, body, method) {
    const options = {method:method || (body ? 'POST' : 'GET'), credentials:'same-origin'};
    if (body) {
      options.headers = {'Content-Type':'application/json'};
      options.body = JSON.stringify(body);
    }
    const response = await fetch(new URL('../api/studio/' + path, location.href), options);
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw Error(typeof data.detail === 'string' ? data.detail : '请求失败（' + response.status + '）');
    }
    return response.json();
  }
  const ignore = new Set(['多少','什么','可以','请问','公司','集团','请给','给出','the','what','is','of','for','and','百万','美元']);
  const synonyms = [
    ['营收','营业收入','net revenues','total revenues','revenue'],
    ['净利润','净收益','net income'], ['调整后ebitda','adjusted ebitda','ebitda'],
    ['全年指引','指引','outlook','guidance'], ['同比','year over year','yoy'],
    ['自由现金流','free cash flow'], ['费用收入','gross fees'], ['每股收益','earnings per share','eps'],
    ['利息费用','interest expense'], ['营业利润','operating income'], ['客房收入','revpar']
  ];
  function normalize(value) { return String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim(); }
  function tokens(input) {
    const q = normalize(input);
    const hits = new Set();
    for (const match of q.matchAll(/[a-z0-9]+|[\u3400-\u9fff]+/g)) {
      const v = match[0];
      if (/^[a-z0-9]+$/.test(v) || v.length < 2) hits.add(v);
      else for (let i=0;i<v.length-1;i++) hits.add(v.slice(i,i+2));
    }
    for (const group of synonyms) {
      if (group.some(term=>q.includes(term))) for (const term of group) hits.add(term);
    }
    return [...hits].filter(t=>!ignore.has(t));
  }
  function searchScore(query, content, terms = tokens(query)) {
    const q = normalize(query), s = normalize(content);
    if (!q) return 0;
    const exact = s.includes(q) ? 14 : 0;
    return exact + terms.reduce((sum,t)=>sum+(s.includes(t) ? Math.min(6,t.length) : 0),0);
  }
  if (!service && 'serviceWorker' in navigator && ['https:','http:'].includes(location.protocol)) {
    const workers = navigator.serviceWorker;
    let controller = workers.controller;
    workers.addEventListener('controllerchange', () => {
      const previous = controller;
      controller = workers.controller;
      if (!previous || !controller || previous === controller || document.getElementById('studio-update')) return;
      const notice = el('aside', null, 'studio-update');
      notice.id = 'studio-update';
      notice.setAttribute('aria-label', '版本更新');
      const editing = byId('report-question')
        ? '请先复制需要保留的问题或校对文字，载入后重新选择原件。'
        : '正在编辑的费用可先保存为草稿。';
      const message = el('span', '新版已就绪。'+editing+'选择“稍后”后，刷新本页也可进入新版。');
      message.setAttribute('role', 'status');
      const reload = el('button', '载入新版');
      const dismiss = el('button', '稍后');
      reload.type = dismiss.type = 'button';
      reload.onclick = () => location.reload();
      dismiss.onclick = () => { notice.remove(); document.querySelector('.topbar a, .mast a, main a')?.focus({preventScroll:true}); };
      notice.append(message, reload, dismiss);
      document.body.prepend(notice);
    });
    window.addEventListener('load', async () => {
      try {
        const registration = await workers.register('./studio-sw.js', {updateViaCache:'none'});
        let checked = Date.now();
        document.addEventListener('visibilitychange', () => {
          if (document.hidden || Date.now() - checked < 3600000) return;
          checked = Date.now();
          registration.update().catch(() => {});
        });
      } catch { /* Browser-only mode remains available without installation. */ }
    });
  }
  function onImagePaste(field, useImage, feedback) {
    field.addEventListener('paste',event=>{
      const clipboard=event.clipboardData;
      if(!clipboard)return;
      const binary=[...(clipboard.items||[])].filter(item=>item.kind==='file');
      const files=Array.from(clipboard.files||[]);
      const html=clipboard.getData('text/html');
      if(!files.length && !binary.length){
        if(/<img(?:\s|>)/i.test(html) && !clipboard.getData('text/plain')){
          event.preventDefault();feedback('这里只收到网页图片。请复制实际截图，或选择本地图片。');
        }
        return;
      }
      event.preventDefault();
      // Some applications include an HTML image wrapper for the very same file. Never render clipboard HTML.
      const htmlImages=html.match(/<img(?:\s|>)/gi)||[];
      const mixedHTML=html.trim() && (htmlImages.length!==1 || html.replace(/<[^<>]*>/g,'').trim());
      if((files.length||binary.length)!==1 || binary.length>1 || clipboard.getData('text/plain').trim() || mixedHTML){
        feedback('一次只粘贴一张截图。图片和文字请分开粘贴。');return;
      }
      const file=files[0]||binary[0]?.getAsFile();
      const extensions={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
      const type=file?.type?.toLowerCase(),extension=Object.hasOwn(extensions,type)?extensions[type]:null;
      if(!extension){feedback('请粘贴 PNG、JPEG 或 WebP 截图。');return;}
      if(!file.size || file.size>15*1024*1024){feedback('截图为空或超过 15 MiB，请换一张较小的图片。');return;}
      useImage(new File([file],'粘贴截图.'+extension,{type:file.type}));
    });
  }
  return {service, byId, el, api, tokens, searchScore, onImagePaste};
})();
