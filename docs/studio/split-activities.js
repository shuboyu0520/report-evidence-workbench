'use strict';
const SplitActivities=(()=>{
  const main='main', database='split-studio-activities-v1';
  let opening,entered;
  const request=req=>new Promise((resolve,reject)=>{
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  async function transact(connection,stores,mode,work) {
    const tx=connection.transaction(stores,mode);
    const complete=new Promise((resolve,reject)=>{
      tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('本次操作已取消。'));tx.onerror=()=>{};
    });
    try {
      const result=await work(name=>tx.objectStore(name));await complete;return result;
    } catch(error) {
      try {tx.abort();} catch {}
      await complete.catch(()=>{});throw error;
    }
  }
  function catalog() {
    if(!opening)opening=new Promise((resolve,reject)=>{
      const req=indexedDB.open(database,1);
      req.onupgradeneeded=()=>{
        const books=req.result.createObjectStore('books',{keyPath:'id'});
        books.createIndex('nameKey','nameKey',{unique:true});
        books.add({id:main,name:'小组账本',nameKey:'小组账本',version:1,created:0});
        req.result.createObjectStore('settings');
      };
      req.onsuccess=()=>{
        req.result.onversionchange=()=>{req.result.close();opening=null;};
        resolve(req.result);
      };
      req.onerror=()=>{opening=null;reject(req.error);};
    });
    return opening;
  }
  function enter() {
    if(!entered) entered=(async()=>{
      const explicit=new URL(location.href).searchParams.get('book');
      const book=await transact(await catalog(),['books','settings'],'readonly',async s=>{
        const id=explicit??await request(s('settings').get('last'))??main;
        return request(s('books').get(id));
      });
      if(!book) throw new DOMException('这项活动不在此设备上。','NotFoundError');
      const url=new URL(location.href);url.searchParams.set('book',book.id);
      history.replaceState(history.state,'',url);
      return book;
    })();
    return entered;
  }
  async function list() {
    const rows=await transact(await catalog(),['books'],'readonly',s=>request(s('books').getAll()));
    return rows.sort((a,b)=>a.created-b.created||a.id.localeCompare(b.id));
  }
  function cleanName(value) {
    const name=String(value).normalize('NFKC').trim();
    if(!name || [...name].length>40 || /\p{C}/u.test(name))throw Error('活动名称须为 1 至 40 个可见字符。');
    return name;
  }
  function newId() {
    if(crypto.randomUUID)return crypto.randomUUID();
    return [...crypto.getRandomValues(new Uint8Array(16))].map(b=>b.toString(16).padStart(2,'0')).join('');
  }
  async function save(name,basis=null) {
    name=cleanName(name);
    try {
      return await transact(await catalog(),['books'],'readwrite',async s=>{
        const books=s('books'), existing=basis && await request(books.get(basis.id));
        if(basis && existing?.version!==basis.version)throw Error('活动名称已在另一窗口变更，请核对后重试。');
        if(existing?.name===name)return existing;
        const row={id:existing?.id||newId(),name,nameKey:name.toLowerCase(),version:(existing?.version||0)+1,created:existing?.created??Date.now()};
        await request(existing?books.put(row):books.add(row));return row;
      });
    } catch(error) {
      if(error.name==='ConstraintError')throw Error('已有同名活动，请换一个名称。');
      throw error;
    }
  }
  async function select(id) {
    await transact(await catalog(),['books','settings'],'readwrite',async s=>{
      if(!await request(s('books').get(id)))throw Error('此活动不在本机账本中。');
      await request(s('settings').put(id,'last'));
    });
    const url=new URL(location.href);url.searchParams.set('book',id);url.hash='';
    return url;
  }
  function attach(book,canLeave,onLeave) {
    const $=id=>document.getElementById(id);
    const broadcast='BroadcastChannel' in window?new BroadcastChannel('split-activities-v1'):null;
    let shown=book,renameBasis=book,busy=false,serial=0;
    function title(record) {
      shown=record;$('wallet-title').textContent=record.name;document.title='SplitAgent · '+record.name;
    }
    async function showList() {
      const render=++serial,rows=await list();
      if(render!==serial)return;
      const current=rows.find(r=>r.id===book.id);if(!current)return;
      title(current);
      if(!$('activities-dialog').open)return;
      const select=$('activity-list'),selected=select.value||book.id;
      select.replaceChildren(...rows.map(row=>new Option(row.name+(row.id===book.id?'（当前）':''),row.id)));
      select.value=selected;
      if(!$('renamed-activity').value || $('renamed-activity').value===renameBasis.name) {
        renameBasis=current;$('renamed-activity').value=current.name;
      }
    }
    async function go(id) {
      const url=await select(id);onLeave();location.replace(url.href);
    }
    async function submit(form,action) {
      if(busy)return;
      busy=true;form.inert=true;$('activity-message').textContent='';
      try {await action();}
      catch(error){$('activity-message').textContent=error.message;await showList();renameBasis=shown;}
      finally {busy=false;form.inert=false;}
    }
    title(book);$('open-activities').hidden=false;
    document.querySelector('.mast .wordmark').href=location.href.split('#')[0];
    $('open-activities').onclick=async()=>{
      $('activity-message').textContent='';$('activity-name').value='';$('renamed-activity').value=shown.name;
      $('activities-dialog').querySelector('details').open=false;
      renameBasis=shown;$('activity-list').value=book.id;$('activities-dialog').showModal();
      try {await showList();}catch(error){$('activity-message').textContent=error.message;}
    };
    $('close-activities').onclick=()=>{if(!busy)$('activities-dialog').close();};
    $('activities-dialog').oncancel=e=>{if(busy)e.preventDefault();};
    $('switch-activity').onsubmit=e=>{e.preventDefault();submit(e.currentTarget,async()=>{
      const id=$('activity-list').value;
      if(id===book.id){$('activities-dialog').close();return;}
      if(canLeave())await go(id);
    });};
    $('create-activity').onsubmit=e=>{e.preventDefault();submit(e.currentTarget,async()=>{
      const name=cleanName($('activity-name').value);
      if(!canLeave())return;
      const created=await save(name);broadcast?.postMessage('changed');await go(created.id);
    });};
    $('rename-activity').onsubmit=e=>{e.preventDefault();submit(e.currentTarget,async()=>{
      renameBasis=await save($('renamed-activity').value,renameBasis);
      $('renamed-activity').value=renameBasis.name;await showList();broadcast?.postMessage('changed');
      $('activity-message').textContent='当前活动名称已保存。';
    });};
    function sync(){showList().catch(()=>{});}
    if(broadcast)broadcast.onmessage=sync;
    window.addEventListener('focus',sync);
    return {go,name:()=>shown.name,changed:()=>broadcast?.postMessage('changed')};
  }
  return {main,enter,list,save,request,transact,attach};
})();
