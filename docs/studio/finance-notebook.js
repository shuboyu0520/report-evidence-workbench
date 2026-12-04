'use strict';

(() => {
  const {byId: $, el} = Studio;
  const panel = $('finance-notebook');
  const save = $('notebook-save');
  const list = $('notebook-items');
  const status = $('notebook-status');
  let current = null;
  let resultShown = false;
  let hasPassages = false;
  let saving = false;
  let entries = [];
  const passageButtons = new Map();
  let transient = false;
  let nextId = 1;
  let revision = 0;
  let channel;
  let scopeKey = '';
  let reviewFilter = '';
  let pageNumber = 0;
  const pageSize = 20;
  let editing = null;
  let lastRemoved = null;

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('finance-evidence-notebook-v1', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('excerpts', {keyPath:'id', autoIncrement:true});
        store.createIndex('note', 'note', {unique:true});
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(Error('Database busy'));
    });
  }

  const database = openDatabase().catch(() => {
    transient = true;
    $('notebook-privacy').textContent = '浏览器存储不可用。底稿仅保留在此页，离开前请导出。';
    updateSave();
    return null;
  });

  function transaction(db, mode, action) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('excerpts', mode);
      const request = action(tx.objectStore('excerpts'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error || Error('Database unavailable'));
    });
  }

  function updateSave() {
    save.hidden = !current;
    const alreadySaved = current && entries.some(item => item.note === current.note);
    $('notebook-open').hidden = !alreadySaved;
    save.disabled = Boolean(saving || alreadySaved);
    save.textContent = alreadySaved ? '已加入底稿' : '加入核对底稿';
    $('notebook-save-help').textContent = current
      ? (transient ? '本页临时底稿，离开前请导出。' : '点击后，本条问题、答案和原文引用会留在此浏览器。')
      : (hasPassages ? '需要留存出处时，可以摘录其中一段，稍后核对。' : resultShown ? '取得可引用的原文后，即可加入底稿。' : '');
  }

  function setCurrent(entry, shown = false, passages = false) {
    passageButtons.clear();
    current = entry;
    resultShown = shown;
    hasPassages = passages;
    updateSave();
  }

  function updatePassageButtons() {
    for (const [button, binding] of passageButtons) {
      const saved = entries.find(entry=>entry.note===binding.entry.note);
      button.disabled = saved || binding.pending;
      button.textContent = saved ? (transient ? '本页已摘录 · ' : '已摘录 · ')+(saved.review?.outcome || '待核对') : '摘录到待核对';
    }
  }

  function originalControls(entry) {
    const controls = el('div',null,'notebook-original');
    const citations = entry.citations || [];
    const pages = [...new Set(citations.map(c=>c.page).filter(p=>Number.isInteger(p) && p>0))];
    if (entry.original && pages.length && !citations.every(c=>/^https:\/\//i.test(c.url))) {
      const select = el('select');
      select.setAttribute('aria-label','要打开的原文页');
      for (const page of pages) select.add(new Option('第 '+page+' 页',String(page)));
      if (pages.length>1) controls.append(select);
      const label = el('label',pages.length>1 ? '选择原文件核对' : '选择原文件核对第 '+pages[0]+' 页','upload-button');
      const file = el('input');
      file.type = 'file';
      file.accept = entry.original.kind === 'pdf' ? '.pdf,application/pdf' : '.txt,text/plain';
      const message = el('span',null,'help');
      message.setAttribute('role','status');
      file.onchange = async () => {
        const candidate = file.files[0];
        file.value = '';
        if (!candidate) return;
        message.textContent = '正在核对原文件…';
        try {
          const {reopenOriginal} = await import('./finance-original.mjs');
          await reopenOriginal(candidate,entry,Number(select.value),file);
          message.textContent = '原件已匹配。';
        } catch(error) {message.textContent=error.message || '无法打开这份原文件。';}
      };
      label.append(file);
      controls.append(label,message);
    } else {
      const seen = new Set();
      for (const citation of citations) {
        if (!citation.url || seen.has(citation.url)) continue;
        let target;
        try {target=new URL(citation.url);} catch {continue;}
        if (target.protocol!=='https:' || target.username || target.password) continue;
        seen.add(citation.url);
        const anchor=el('a',citation.page ? '打开公开原文第 '+citation.page+' 页 ↗' : '打开公开出处 ↗');
        anchor.href=target.href; anchor.target='_blank'; anchor.rel='noopener noreferrer';
        controls.append(anchor);
      }
    }
    return controls;
  }

  function sourceKey(entry) {
    return entry.original?.sha256 || 'name:' + entry.source;
  }

  function reviewState(entry) {
    if (entry.kind!=='passage') return 'answer';
    if (!entry.review) return 'pending';
    return entry.review.outcome==='仍缺依据' ? 'needs_source' : 'checked';
  }

  function selectedEntries(all, key, filter) {
    return all.filter(entry=>(!key || sourceKey(entry)===key) && (!filter || reviewState(entry)===filter));
  }

  function renderScopes() {
    const groups = new Map();
    const nameCounts = new Map();
    for (const entry of entries) {
      const key=sourceKey(entry);
      if (!groups.has(key)) {
        groups.set(key,{name:entry.source,count:0});
        nameCounts.set(entry.source,(nameCounts.get(entry.source)||0)+1);
      }
      groups.get(key).count++;
    }
    const select=$('notebook-scope');
    const options=[new Option('全部资料（'+entries.length+' 条）','')];
    for (const [key,group] of groups) {
      const id = nameCounts.get(group.name)>1 ? ' · '+(key.startsWith('name:')?'按资料名归档':key.slice(0,8)) : '';
      options.push(new Option(group.name+id+'（'+group.count+' 条）',key));
    }
    if (scopeKey && !groups.has(scopeKey)) options.push(new Option('所选资料（0 条）',scopeKey));
    select.replaceChildren(...options);
    select.value=scopeKey;
    $('notebook-scope-field').hidden = groups.size<2 && !scopeKey;
  }

  function render() {
    const expanded = new Set(Array.from(list.querySelectorAll('details[open]'), item => item.dataset.id));
    const focused = document.activeElement;
    const focusedRow = focused?.matches('#notebook-items summary') ? focused.closest('details').dataset.id : null;
    renderScopes();
    const scoped = selectedEntries(entries,scopeKey,reviewFilter);
    const pageCount=Math.max(1,Math.ceil(scoped.length/pageSize));
    pageNumber=Math.min(pageNumber,pageCount-1);
    $('notebook-pages').hidden=pageCount===1;
    $('notebook-page').textContent=(pageNumber+1)+' / '+pageCount+' 页 · '+scoped.length+' 条';
    $('notebook-prev').disabled=pageNumber===0;
    $('notebook-next').disabled=pageNumber===pageCount-1;
    $('notebook-review-filter').value=reviewFilter;
    $('notebook-review-field').hidden=!reviewFilter && !entries.some(entry=>(!scopeKey || sourceKey(entry)===scopeKey) && entry.kind==='passage');
    const rows = scoped.slice(pageNumber*pageSize,(pageNumber+1)*pageSize).map(entry => {
      const row = el('li');
      const details = el('details');
      details.dataset.id = String(entry.id);
      details.open = expanded.has(details.dataset.id);
      const title = el('summary');
      title.append(el('strong', entry.question), el('span', entry.source, 'notebook-source'));
      if (entry.imported) title.append(el('span','从备份导入','notebook-source'));
      if (entry.kind === 'passage') title.append(el('span',entry.review ? '人工复核 · '+entry.review.outcome : '待核对','notebook-source'));
      details.append(title, el('pre', entry.note, 'notebook-text'),originalControls(entry));
      if (entry.kind === 'passage') {
        if (entry.review) details.append(el('p',entry.review.comment,'review-summary'));
        const review=el('button',entry.review ? '修改复核记录' : '记录人工复核','text-button');
        review.type='button';
        review.dataset.review=String(entry.id);
        review.onclick=()=>openReview(entry);
        details.append(review);
      }
      const remove = el('button', '移除', 'text-button');
      remove.type = 'button';
      remove.setAttribute('aria-label', '从底稿移除：' + entry.question);
      remove.onclick = () => removeEntry(entry, remove);
      row.append(details, remove);
      return row;
    });
    list.replaceChildren(...rows);
    if (focusedRow) list.querySelector('details[data-id="'+focusedRow+'"] > summary')?.focus({preventScroll:true});
    const passages=entries.filter(entry=>entry.kind==='passage');
    const checked=passages.filter(entry=>entry.review?.outcome==='已对照原文').length;
    const pending=passages.filter(entry=>!entry.review).length;
    const missing=passages.length-checked-pending;
    $('notebook-count').textContent = entries.length + ' 条摘录' + (pending ? ' · '+pending+' 条待核对' : '')+
      (missing ? ' · '+missing+' 条仍缺依据' : '')+(checked ? ' · '+checked+' 条已人工核对' : '');
    $('notebook-empty').hidden = scoped.length>0;
    $('notebook-empty').textContent = reviewFilter ? '当前范围没有这种复核状态的摘录。可切换到“全部摘录”。' : scopeKey ? '这份资料目前没有摘录。可切换范围查看其他底稿。'
      : '查到结果后，可保存有依据的答案，也可摘录一段原文留待核对。';
    $('notebook-export').hidden = !scoped.length;
    $('notebook-export').textContent = (pageCount>1 ? '导出全部匹配的 ' : '导出所示 ')+scoped.length+' 条';
    $('notebook-export-options').hidden = !scoped.length;
    updateSave();
    updatePassageButtons();
  }

  async function refresh() {
    const version = ++revision;
    const db = await database;
    if (db) {
      const records = await transaction(db, 'readonly', store => store.getAll());
      if (version !== revision) return;
      entries = records;
    }
    render();
  }

  function sync() {
    refresh().catch(() => { status.textContent = '暂时无法读取本机底稿，请重新打开本页。'; });
  }

  const reviewDialog=$('notebook-review'), reviewComment=$('review-comment');
  function openReview(entry) {
    if (reviewDialog.open) return;
    editing={id:entry.id,note:entry.note,revision:entry.review?.revision || 0};
    const pages=[...new Set((entry.citations || []).map(c=>c.page).filter(Number.isInteger))];
    $('review-source').textContent=entry.source+(pages.length ? ' · 原文第 '+pages.join('、')+' 页' : '');
    $('review-quote').textContent=(entry.citations || []).map(c=>c.quote).join('\n');
    $('review-decision').value=entry.review?.outcome==='仍缺依据' ? 'needs_source' : 'checked';
    reviewComment.value=entry.review?.comment || '';
    reviewComment.setCustomValidity('');
    $('review-feedback').textContent='';
    $('review-submit').disabled=false;
    reviewDialog.showModal();
    $('review-decision').focus();
  }
  $('review-cancel').onclick=()=>reviewDialog.close();
  reviewDialog.addEventListener('close',()=>{
    const target=editing && list.querySelector('button[data-review="'+editing.id+'"]');
    editing=null;
    (target || panel.querySelector('summary')).focus();
  });
  reviewComment.oninput=()=>reviewComment.setCustomValidity('');
  $('review-form').onsubmit=async event=>{
    event.preventDefault();
    const original=editing, comment=reviewComment.value.trim(), submit=$('review-submit');
    if (!original || submit.disabled) return;
    if (!comment) {
      reviewComment.setCustomValidity('请填写核对说明。');
      reviewComment.reportValidity();
      return;
    }
    const outcome=$('review-decision').value==='checked' ? '已对照原文' : '仍缺依据';
    const review={outcome,comment,updatedAt:new Date().toISOString(),revision:original.revision+1};
    let error='';
    function update(entry) {
      if (!entry || entry.note!==original.note) error='这条摘录已移除。可以先复制说明，再返回底稿。';
      else if ((entry.review?.revision || 0)!==original.revision) error='另一窗口已更新这条记录。可以先复制说明，再重新打开最新记录。';
      else return {...entry,review};
    }
    submit.disabled=true;
    try {
      const db=await database;
      if (db) {
        await transaction(db,'readwrite',store=>{
          const request=store.get(original.id);
          request.onsuccess=()=>{const changed=update(request.result);if (changed) store.put(changed);};
          return request;
        });
      } else {
        const i=entries.findIndex(entry=>entry.id===original.id);
        const changed=update(entries[i]);
        if (changed) entries[i]=changed;
      }
      if (error) {if (editing===original) $('review-feedback').textContent=error;return;}
      await refresh();
      if (db) channel?.postMessage('changed');
      if (editing===original && reviewDialog.open) reviewDialog.close();
      status.textContent=transient ? '复核记录已保存在本页，离开前请导出。' : '人工复核记录已保存。';
    } catch {
      if (editing===original) {
        $('review-feedback').textContent='保存未完成。说明仍在，可再次保存。';
        submit.disabled=false;
      }
    }
  };

  async function addEntry(entry) {
    const db = await database;
    if (db) {
      // Identical text in a legacy note does not identify which private file was used.
      await transaction(db, 'readwrite', store => {
        const index=store.index('note');
        const lookup=index.getKey(entry.note);
        lookup.onsuccess=()=>{
          if (lookup.result === undefined) store.add(entry);
        };
        return lookup;
      });
    } else if (!entries.some(item => item.note === entry.note)) {
      entries.push({...entry, id:nextId++});
    }
    await refresh();
    if (db) channel?.postMessage('changed');
  }

  save.onclick = async () => {
    if (saving || !current) return;
    const entry = current;
    saving = true;
    updateSave();
    try {
      await addEntry(entry);
      status.textContent = transient ? '已加入本页临时底稿。' : '已加入本机核对底稿。';
    } catch {
      status.textContent = '未能保存本条，已有摘录可继续导出。请检查浏览器存储空间。';
      if (entry === current) $('notebook-save-help').textContent = status.textContent;
    } finally {
      saving = false;
      save.disabled = !current || entries.some(item => item.note === current.note);
    }
  };

  async function removeEntry(entry, button) {
    const index = Array.from(list.children).indexOf(button.closest('li'));
    button.disabled = true;
    let removed;
    function matches(row) {
      return row && row.note===entry.note && (row.review?.revision || 0)===(entry.review?.revision || 0);
    }
    try {
      const db = await database;
      if (db) await transaction(db,'readwrite',store=>{
        const get=store.get(entry.id);
        get.onsuccess=()=>{if (matches(get.result)) {removed=get.result;store.delete(entry.id);}};
        return get;
      });
      else {
        const row=entries.find(item=>item.id===entry.id);
        if (matches(row)) {removed=row;entries=entries.filter(item=>item.id!==row.id);}
      }
      await refresh();
      if (removed) {
        if (db) channel?.postMessage('changed');
        lastRemoved=removed;
        $('notebook-removed-label').textContent='已移除“'+removed.question+'”。';
        $('notebook-removed').hidden=false;
        status.textContent='';
      } else status.textContent='这条摘录已在其他窗口变更，请核对最新记录。';
      const remaining=list.querySelectorAll('summary');
      (remaining[Math.min(index,remaining.length-1)] || (removed && $('notebook-undo')) || panel.querySelector('summary')).focus();
    } catch {
      button.disabled = false;
      status.textContent = '移除未完成，请重试。';
    }
  }

  $('notebook-undo').onclick=async event=>{
    const removed=lastRemoved,button=event.currentTarget;
    if (!removed || button.disabled) return;
    button.disabled=true;
    try {
      // addEntry checks the unique note inside the transaction. A more recent local copy wins.
      const {id,...entry}=removed;
      await addEntry(entry);
      if (lastRemoved!==removed) return;
      lastRemoved=null;
      $('notebook-removed').hidden=true;
      status.textContent='这条摘录已在底稿中。';
      const restored=entries.find(item=>item.note===removed.note);
      if (restored) showRecord(restored);
    } catch {
      status.textContent='恢复未完成，可重试撤销。';
    } finally {button.disabled=false;}
  };

  $('notebook-export').onclick = async () => {
    const key=scopeKey, filter=reviewFilter, format=$('notebook-format').value;
    try {
      const db=await database;
      const all=db ? await transaction(db,'readonly',store=>store.getAll()) : entries;
      const scoped=selectedEntries(all,key,filter);
      if (key!==scopeKey || filter!==reviewFilter) return;
      if (!scoped.length) {
        status.textContent='当前范围没有可导出的摘录。';
        sync();
        return;
      }
      if (format==='print') {
        const {previewNotebook}=await import('./finance-print.mjs');
        previewNotebook(scoped);
        return;
      }
      let blob, extension;
      if (format==='backup') {
        const {notebookBackup}=await import('./finance-notebook-backup.mjs');
        try {blob=notebookBackup(scoped);} catch(error) {status.textContent=error.message;return;}
        extension='json';
      } else {
        const csv=format==='csv';
        const text = csv ? (await import('./finance-notebook-csv.mjs')).notebookCSV(scoped)
          : ['财报核对底稿', '共 ' + scoped.length + ' 条摘录', '',
            ...scoped.map((entry, index) => '第 ' + (index + 1) + ' 条'+(entry.imported ? '（从备份导入）' : '')+'\n' + entry.note +
              (entry.review ? '\n\n人工复核 · '+entry.review.outcome+'\n'+entry.review.comment+'\n'+entry.review.updatedAt : ''))
          ].join('\n\n');
        blob=new Blob(['\uFEFF',text],{type:csv?'text/csv;charset=utf-8':'text/plain;charset=utf-8'});
        extension=csv?'csv':'txt';
      }
      const link = el('a');
      link.href = URL.createObjectURL(blob);
      link.download = '财报核对底稿.'+extension;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      status.textContent = '已生成包含 ' + scoped.length + ' 条摘录的底稿。';
    } catch { status.textContent = '暂时无法读取底稿，请重试导出。'; }
  };

  const uploadBackup=$('notebook-import'), preview=$('notebook-import-preview'), confirmImport=$('notebook-import-confirm');
  const importMessage=$('notebook-import-status');
  let importSequence=0, incoming=null;
  function resetImport() {
    ++importSequence;
    incoming=null;
    preview.hidden=true;
    confirmImport.disabled=false;
    uploadBackup.disabled=false;
    $('notebook-import-cancel').disabled=false;
  }
  $('notebook-import-cancel').onclick=()=>{
    resetImport();
    importMessage.textContent='已取消导入。';
    uploadBackup.focus();
  };
  uploadBackup.onchange=async()=>{
    const file=uploadBackup.files[0];
    uploadBackup.value='';
    if (!file) return;
    resetImport();
    const sequence=importSequence;
    importMessage.textContent='正在检查备份…';
    try {
      const {readNotebookBackup,newNotebookEntries}=await import('./finance-notebook-backup.mjs');
      const found=await readNotebookBackup(file);
      const db=await database;
      const existing=db ? await transaction(db,'readonly',store=>store.getAll()) : entries;
      if (sequence!==importSequence) return;
      const additions=newNotebookEntries(existing,found);
      const count=additions.length;
      incoming={additions,total:found.length};
      $('notebook-import-summary').textContent='备份含 '+found.length+' 条摘录，预计添加 '+count+' 条，跳过 '+(found.length-count)+' 条重复项。';
      importMessage.textContent=transient ? '当前仅能导入本页，离开前请重新导出。' : '';
      preview.hidden=false;
      confirmImport.disabled=count===0;
      (count ? confirmImport : $('notebook-import-cancel')).focus();
    } catch(error) {if(sequence===importSequence) importMessage.textContent=error.message || '读取备份失败。';}
  };
  confirmImport.onclick=async()=>{
    if (!incoming || confirmImport.disabled) return;
    const batch=incoming;
    confirmImport.disabled=uploadBackup.disabled=$('notebook-import-cancel').disabled=true;
    try {
      const {newNotebookEntries}=await import('./finance-notebook-backup.mjs');
      const db=await database;
      let added;
      if (db) {
        await transaction(db,'readwrite',store=>{
          const all=store.getAll();
          all.onsuccess=()=>{
            // A duplicate removed in another tab after preview must stay removed.
            added=newNotebookEntries(all.result,batch.additions);
            added.forEach(entry=>store.add(entry));
          };
          return all;
        });
      } else {
        added=newNotebookEntries(entries,batch.additions);
        entries.push(...added.map(entry=>({...entry,id:nextId++})));
      }
      if (added.length) {
        const keys=new Set(added.map(sourceKey));
        scopeKey=keys.size===1 ? sourceKey(added[0]) : '';
        reviewFilter='';
        pageNumber=0;
      }
      resetImport();
      await refresh();
      if (db && added.length) channel?.postMessage('changed');
      importMessage.textContent='已添加 '+added.length+' 条摘录，跳过 '+(batch.total-added.length)+' 条重复项。'+(transient?'离开前请导出本页底稿。':'');
      uploadBackup.focus();
    } catch {
      confirmImport.disabled=uploadBackup.disabled=$('notebook-import-cancel').disabled=false;
      importMessage.textContent='这批摘录未能写入。请检查浏览器存储空间后重试。';
    }
  };

  try {
    channel = new BroadcastChannel('finance-evidence-notebook-v1');
    channel.onmessage = sync;
  } catch { /* Opening the notebook also refreshes its contents. */ }
  panel.addEventListener('toggle', () => { if (panel.open) sync(); });
  $('notebook-scope').onchange=e=>{scopeKey=e.target.value;pageNumber=0;render();};
  $('notebook-review-filter').onchange=e=>{reviewFilter=e.target.value;pageNumber=0;render();};
  function turnPage(step) {
    pageNumber=Math.max(0,pageNumber+step);
    render();
    list.querySelector('summary')?.focus();
  }
  $('notebook-prev').onclick=()=>turnPage(-1);
  $('notebook-next').onclick=()=>turnPage(1);
  function showRecord(saved) {
    panel.open=true;
    if (!saved) {panel.querySelector('summary').focus();return;}
    if (scopeKey && scopeKey!==sourceKey(saved)) scopeKey=sourceKey(saved);
    if (reviewFilter && reviewState(saved)!==reviewFilter) reviewFilter='';
    const index=selectedEntries(entries,scopeKey,reviewFilter).findIndex(entry=>entry.id===saved.id);
    pageNumber=Math.floor(index/pageSize);
    render();
    const row=list.querySelector('details[data-id="'+saved.id+'"]');
    row.open=true;
    row.querySelector('summary').focus();
  }
  $('notebook-open').onclick = event => {
    event.preventDefault();
    showRecord(entries.find(entry=>entry.note===current?.note));
  };
  window.addEventListener('pageshow', sync);
  function bindPassage(button,entry,feedback=$('report-copy-status')) {
    const binding = {entry,pending:false};
    passageButtons.set(button,binding);
    updatePassageButtons();
    button.onclick = async () => {
      binding.pending=true;
      updatePassageButtons();
      try {
        await addEntry(entry);
        feedback.textContent = transient ? '已加入本页临时底稿，离开前请导出。' : '所选原文已加入待核对底稿。';
      } catch {
        feedback.textContent='未能保存摘录，请检查存储空间后重试。';
      } finally {
        binding.pending=false;
        updatePassageButtons();
      }
    };
    return () => {if (passageButtons.get(button)===binding) {passageButtons.delete(button);button.onclick=null;}};
  }
  window.FinanceNotebook = {setCurrent,bindPassage};
  panel.hidden = false;
  sync();
})();
