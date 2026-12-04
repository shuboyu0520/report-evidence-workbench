const $ = (root, name) => root.querySelector('[data-view="' + name + '"]');
const localText = new WeakMap();
const compactText = text => text.normalize('NFKC').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
const escapeTerm = value => value.replace(/[$.*+?^{}()|[\]\\]/g,'\\$&');

// Reading aids for exact, everyday Chinese metric names. Search still matches a literal original phrase.
const cashFlowTerms=['Net cash generated from operating activities','Net cash provided by operating activities','Net cash from operating activities'];
const metricTerms=[
  [/^(?:合并|集团)?营业总收入$/,['Total operating revenue','Total revenue'],'在合并利润表核对总额及收入构成。'],
  [/^(?:合并|集团)?(?:营业收入|营收)$/,['Operating revenue','Revenue'],'同一词也可能出现在业务分部，请核对报表标题。'],
  [/^(?:合并|集团)?(?:净利润|净收益)$/,['Profit for the year','Profit for the period','Net income'],'请核对整行。若后接 attributable to，还需看利润归属于谁。'],
  [/^(?:归母净利润|归属于(?:母公司股东|公司股东)的?净利润)$/,['Equity holders of the parent','Equity shareholders of the Company','Owners of the Company','Profit attributable to shareholders'],'在利润归属项目下核对母公司股东份额，综合收益也可能列出同名股东行。'],
  [/^(?:合并)?(?:经营现金流|经营活动现金流(?:量)?(?:净额)?|经营活动产生的现金流量净额)$/,cashFlowTerms,'在现金流量表核对经营活动的小计和流入流出方向。'],
];
const reportingCurrency=[/^(?:报告币种(?:及单位)?|列报货币|报表币种|金额单位)$/,['Presentation currency','Presented in','Rounded to the nearest'],'请在编制基础或会计政策中核对报告币种、单位及例外。'];

export function originalTermsFor(text) {
  return [...metricTerms,reportingCurrency].find(([pattern])=>pattern.test(compactText(text)));
}

// Only label literal matches. A visible heading next to its dates helps readers
// choose among many hits, without interpreting a figure or the ownership of a row.
export function financialSearchHeading(text,term) {
  if (!metricTerms.some(([,terms])=>terms.some(t=>t.toLowerCase()===term.toLowerCase()))) return '';
  const start=text.slice(0,550);
  const heading=/\b((?:consolidated\s+|group\s+)?(?:income statements?|statements? of (?:profit (?:or|and) loss|operations|income|earnings)|cash flow statements?|statements? of cash flows?))\s+(?=(?:for (?:the )?|years? ended|52 weeks ended|53 weeks ended))/i.exec(start);
  if (!heading) return '';
  const context=start.slice(Math.max(0,heading.index-45),heading.index+heading[0].length+190);
  if (/\b(?:segment|adjusted|pro forma|parent (?:company|entity)|condensed interim|quarter|three months|six months|nine months)\b/i.test(context) ||
      !/\b(?:consolidated|group)\b/i.test(context) || new Set(context.match(/\b20\d\d\b/g)).size<2) return '';
  const cash=/cash flow/i.test(heading[1]);
  const askedCash=cashFlowTerms.some(t=>t.toLowerCase()===term.toLowerCase());
  return cash===askedCash ? heading[1].trim() : '';
}

const statementBookmarks = [
  [/^(?:income statements?|(?:statements?|accounts?) of (?:profit (?:or|and) loss|income|earnings|operations))\b/i,'利润表'],
  [/^statements? of (?:other )?comprehensive income\b/i,'综合收益表'],
  [/^(?:balance sheets?|statements? of financial position)\b/i,'资产负债表'],
  [/^(?:cash flow statements?|statements? of cash flows?)\b/i,'现金流量表'],
  [/^statements? of changes in (?:shareholders[’']? )?equity\b/i,'权益变动表'],
  [/^notes (?:to|forming part of) (?:the )?(?:consolidated )?(?:financial statements?|accounts)\b/i,'财报附注'],
];

// Use only destinations that PDF.js can resolve inside this document. Titles never become markup or URLs.
export async function pdfOutlineEntries(pdf) {
  const tree=await pdf.getOutline();
  if (!Array.isArray(tree) || !tree.length || tree.length>1200) return [];
  const stack=tree.slice().reverse(), chapters=[], seen=new Set();
  while (stack.length) {
    const item=stack.pop();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    if (seen.size>1200 || stack.length+(item.items?.length || 0)>1200) return [];
    if (Array.isArray(item.items)) for (let i=item.items.length-1;i>=0;i--) stack.push(item.items[i]);
    if (item.url || item.unsafeUrl || item.action || item.attachment || item.setOCGState || !item.dest || typeof item.title!=='string') continue;
    const title=compactText(item.title).slice(0,300);
    if (!title) continue;
    let destination=item.dest;
    try {
      if (typeof destination==='string') {
        if (!destination || destination.length>1000 || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(destination)) continue;
        destination=await pdf.getDestination(destination);
      }
      if (!Array.isArray(destination)) continue;
      const ref=destination[0];
      let index;
      if (Number.isSafeInteger(ref)) index=ref;
      else if (Number.isSafeInteger(ref?.num) && ref.num>0 && Number.isSafeInteger(ref.gen) && ref.gen>=0)
        index=await pdf.getPageIndex(ref);
      if (!Number.isSafeInteger(index) || index<0 || index>=pdf.numPages) continue;
      const rank=statementBookmarks.findIndex(([pattern])=>pattern.test(title.replace(/^consolidated\s+/i,'')));
      chapters.push({title,page:index+1,category:rank<0?'':statementBookmarks[rank][1]});
    } catch { /* A broken bookmark should not hide the other usable chapters. */ }
  }
  return chapters;
}

function makeDialog() {
  const dialog = document.createElement('dialog');
  dialog.id = 'source-viewer';
  dialog.className = 'source-viewer';
  dialog.setAttribute('aria-labelledby', 'source-name');
  dialog.innerHTML = `
    <div class="source-reader">
      <header class="source-reader-head">
        <div><span class="source-caption">原文对照</span><h2 id="source-name" data-view="name"></h2></div>
        <form method="dialog"><button class="secondary" autofocus>关闭</button></form>
      </header>
      <details class="source-extract"><summary>查看本题引用</summary><div data-view="quotes"></div></details>
      <nav class="source-controls" aria-label="原文翻页">
        <button type="button" data-view="previous">上一页</button>
        <span data-view="position" role="status"></span>
        <button type="button" data-view="next">下一页</button>
        <button type="button" data-view="return" hidden></button>
        <button type="button" data-view="zoom" aria-pressed="false" hidden>放大原页</button>
        <button type="button" data-view="text-mode" aria-pressed="false" hidden>阅读文字</button>
        <a data-view="original" target="_blank" rel="noopener noreferrer" hidden>单独打开 PDF ↗</a>
      </nav>
      <details class="source-tools">
        <summary>跳页与全文查找</summary>
        <div class="source-toolbox">
          <form class="source-outline" data-view="outline-form" hidden>
            <label for="source-chapter">原件目录</label>
            <select id="source-chapter" data-view="chapter"></select>
            <button type="submit" disabled>打开章节</button>
          </form>
          <form data-view="jump-form" novalidate>
            <label for="source-destination">页码</label>
            <input id="source-destination" data-view="destination" type="text" inputmode="numeric" maxlength="5" placeholder="页码">
            <button type="submit">前往</button>
          </form>
          <form data-view="search-form" role="search">
            <label for="source-keyword">原文关键词</label>
            <input id="source-keyword" data-view="keyword" type="search" maxlength="120" placeholder="如 Net income">
            <button type="submit">查找</button>
          </form>
          <div class="source-term-options" data-view="term-options" hidden>
            <p data-view="term-hint"></p>
            <div data-view="term-buttons" role="group" aria-label="选择英文原词并查找"></div>
          </div>
          <p data-view="feedback" role="status"></p>
          <button data-view="scan-this" class="text-button" type="button" hidden>摘录当前页图像</button>
          <div class="source-display-options" data-view="display-options" hidden></div>
          <select data-view="matches" aria-label="选择关键词匹配页" hidden></select>
          <div class="source-match-clip" data-view="match-clip" hidden>
            <blockquote data-view="matched-text"></blockquote>
            <button data-view="save-match" type="button" class="text-button">摘录到待核对</button>
            <p data-view="save-feedback" role="status"></p>
          </div>
        </div>
      </details>
      <div class="source-body" data-view="body" tabindex="0" role="region" aria-label="原文页面">
        <p data-view="notice" role="status"></p>
        <pre data-view="text" hidden></pre><canvas data-view="canvas" hidden></canvas>
      </div>
    </div>`;
  document.body.append(dialog);
  return dialog;
}

// The upload is only read when a reader asks to see the original page.
export function openSourcePage(active, citedPage, quotes, {search=false,bindQuote,scan=false}={}) {
  if (document.querySelector('#source-viewer[open]')) return;
  const dialog = makeDialog();
  const node = name => $(dialog, name);
  node('name').textContent = active.name;
  const excerpt = dialog.querySelector('details');
  excerpt.hidden = !quotes.length;
  for (const quote of quotes) {
    const text = document.createElement('blockquote');
    text.textContent = quote;
    node('quotes').append(text);
  }
  const isPDF = /\.pdf$/i.test(active.file.name);
  const initialPage=citedPage || 1;
  let current = initialPage, total = 0, doc, task, rendered, lines, enlarged = false, readingText=false;
  let renderId = 0, searchId = 0, indexing;
  let scanReview,scanLoading,manualPage=scan?initialPage:null;
  const updateScan=()=>{
    const enabled=Boolean(total && (manualPage===current || (scan && active.imagePages?.includes(current))));
    scanReview?.setPage(current,enabled);
    node('scan-this').hidden=!(total && isPDF && bindQuote && active.identity?.sha256) || Boolean(scanReview && enabled);
  };
  function startScan() {
    if (!scanLoading) scanLoading=import('./financial-scan-page.mjs').then(({attachScanReview})=>{
      if (!dialog.open) return;
      scanReview=attachScanReview(dialog,n=>doc.getPage(n),bindQuote);
      updateScan();
    }).catch(()=>{
      scanLoading=null;
      node('feedback').textContent='单页摘录暂不可用，可单独打开 PDF 核对。';
    });
    updateScan();
  }
  node('scan-this').onclick=()=>{
    manualPage=current;
    startScan();
    scanLoading.then(()=>{if (dialog.open && manualPage===current) dialog.querySelector('[data-scan=draft]')?.focus({preventScroll:true});});
  };
  const passages=new Map();
  let boundPage=null,unbind;
  function updateMatch() {
    const quote=passages.get(current);
    const visible=Boolean(quote);
    node('match-clip').hidden=!visible;
    node('save-match').hidden=!bindQuote;
    if (boundPage===current && visible) return;
    unbind?.();unbind=null;boundPage=null;
    node('save-feedback').textContent='';
    if (visible) {
      node('matched-text').textContent=quote;
      if (bindQuote) unbind=bindQuote(node('save-match'),{page:current,quote},compactText(node('keyword').value),node('save-feedback'));
      boundPage=current;
    }
  }
  const compactViewport=matchMedia('(max-width:560px) and (max-height:500px)');
  const tools=dialog.querySelector('.source-tools');
  function toolsTitle() {
    const outlined=!node('outline-form').hidden;
    tools.querySelector('summary').textContent=compactViewport.matches && isPDF
      ? (outlined?'目录、跳页、查找与阅读选项':'跳页、查找与阅读选项')
      : (outlined?'原件目录、跳页与全文查找':'跳页与全文查找');
  }
  async function loadOutline(pdf) {
    const chapters=await pdfOutlineEntries(pdf).catch(()=>[]);
    if (!dialog.open || !chapters.length) return;
    const select=node('chapter');
    select.replaceChildren(new Option('选择原文件中的章节',''));
    const separateIncome=chapters.some(chapter=>chapter.category==='利润表');
    for (const priority of [true,false]) {
      const group=document.createElement('optgroup');
      group.label=priority?'财务报表与附注':'其他原文章节';
      for (const chapter of chapters.filter(row=>Boolean(row.category)===priority)) {
        const heading=chapter.category==='综合收益表' && !separateIncome?'利润相关 · 综合收益表':chapter.category;
        group.append(new Option((heading?heading+' · ':'')+chapter.title+' · 第 '+chapter.page+' 页',String(chapter.page)));
      }
      if (group.children.length) select.append(group);
    }
    const button=node('outline-form').querySelector('button');
    select.onchange=()=>{button.disabled=!select.value;};
    node('outline-form').onsubmit=event=>{
      event.preventDefault();
      const page=Number(select.value);
      if (!chapters.some(chapter=>chapter.page===page)) return;
      navigate(page);
      tools.open=false;
      node('body').focus({preventScroll:true});
    };
    node('outline-form').hidden=false;toolsTitle();
  }
  function placeReadingOptions() {
    const compact=compactViewport.matches && isPDF;
    const destination=compact?node('display-options'):dialog.querySelector('.source-controls');
    const buttons=[node('zoom'),node('text-mode'),node('original')];
    const focused=document.activeElement;
    for (const button of buttons) destination.append(button);
    node('display-options').hidden=!compact;
    toolsTitle();
    node('return').textContent=compact?'返回引文':'返回引用页 '+citedPage;
    if (citedPage) node('return').setAttribute('aria-label','返回引用页 '+citedPage);
    if (buttons.includes(focused)) {
      if (compact) tools.open=true;
      focused.focus({preventScroll:true});
    }
  }
  function focusOriginalInCompactView() {
    if (!compactViewport.matches) return;
    tools.open=false;
    node('body').focus({preventScroll:true});
  }
  placeReadingOptions();
  compactViewport.addEventListener('change',placeReadingOptions);
  const controls = () => {
    node('zoom').hidden = !isPDF || !total || readingText;
    node('text-mode').hidden = !isPDF || !total;
    node('previous').disabled = !total || current <= 1;
    node('next').disabled = !total || current >= total;
    node('return').hidden = !citedPage || !total || current === citedPage;
    node('jump-form').querySelector('button').disabled = !total;
    node('search-form').querySelector('button').disabled = !total;
    if (!node('matches').hidden) node('matches').value = String(current);
    updateMatch();
    updateScan();
    node('position').textContent = total ? '第 ' + current + ' / ' + total + ' 页' : '正在读取原页…';
    if (isPDF) {
      node('original').href = (active.publicURL || active.url) + '#page=' + current;
      node('original').hidden = false;
    }
  };
  function displayText(value) {
    const text=node('text'),term=passages.has(current) && compactText(node('keyword').value);
    text.hidden=false;
    const match=term && new RegExp(term.split(' ').map(escapeTerm).join('\\s+'),'iu').exec(value);
    if (!match) {text.textContent=value;return;}
    const mark=document.createElement('mark');
    mark.textContent=match[0];
    text.replaceChildren(value.slice(0,match.index),mark,value.slice(match.index+match[0].length));
    const body=node('body');
    body.scrollTop+=mark.getBoundingClientRect().top-body.getBoundingClientRect().top-28;
  }
  async function show(pageNumber) {
    const id = ++renderId;
    rendered?.cancel();
    current = pageNumber;
    node('destination').value = String(pageNumber);
    controls();
    const canvas = node('canvas'), text = node('text'), notice = node('notice');
    canvas.hidden = text.hidden = true;
    notice.textContent = '正在显示原页…';
    node('body').scrollTo(0, 0);
    if (!isPDF || (readingText && active.pages?.[current-1])) {
      displayText(isPDF ? active.pages[current-1].join('\n') : lines[current - 1]);
      notice.textContent = text.textContent.trim() ? (isPDF?'表格列的位置请对照原页。':'') : (isPDF?'本页没有可提取的文字，可切回原页查看。':'这一页没有文字。');
      return;
    }
    let page;
    try {
      page = await doc.getPage(current);
      if (id !== renderId || !dialog.open) return;
      if (readingText) {
        const content=await page.getTextContent();
        if (id!==renderId || !dialog.open) return;
        displayText(content.items.filter(item=>typeof item.str==='string').map(item=>item.str+(item.hasEOL?'\n':' ')).join('').trim());
        notice.textContent=text.textContent ? '表格列的位置请对照原页。' : '本页没有可提取的文字，可切回原页查看。';
        return;
      }
      const base = page.getViewport({scale:1});
      const cssWidth = Math.max(160, Math.min(1100, node('body').clientWidth - 28)) * (enlarged ? 2 : 1);
      // Bound canvas memory even for very tall pages.
      const scale = Math.min((cssWidth / base.width) * Math.min(devicePixelRatio || 1, 2),
        4096 / Math.max(base.height, base.width), Math.sqrt(5500000 / (base.height * base.width)));
      const view = page.getViewport({scale});
      // Each pending PDF.js render owns its canvas across rapid page changes.
      const fresh = document.createElement('canvas');
      fresh.dataset.view = 'canvas';
      fresh.width = Math.ceil(view.width);
      fresh.height = Math.ceil(view.height);
      if (enlarged) { fresh.style.width = cssWidth + 'px'; fresh.style.maxWidth = 'none'; }
      fresh.setAttribute('role', 'img');
      fresh.setAttribute('aria-label', '原始 PDF 第 ' + current + ' 页');
      rendered = page.render({canvasContext:fresh.getContext('2d'), viewport:view});
      await rendered.promise;
      if (id !== renderId || !dialog.open) return;
      canvas.replaceWith(fresh);
      notice.textContent = '';
    } catch {
      if (id === renderId && dialog.open) notice.textContent = '本页无法渲染，可以单独打开 PDF 核对。';
    } finally { page?.cleanup(); }
  }
  function navigate(pageNumber) {
    searchId++;
    if (node('feedback').textContent === '正在查找本机原文…') node('feedback').textContent = '';
    show(pageNumber);
  }
  node('previous').onclick = () => { if (current > 1) navigate(current - 1); };
  node('next').onclick = () => { if (current < total) navigate(current + 1); };
  node('return').onclick = () => {
    node('feedback').textContent = '';
    navigate(citedPage);
    node('body').focus({preventScroll:true});
  };
  node('jump-form').onsubmit = event => {
    event.preventDefault();
    const field = node('destination');
    const value = field.value.normalize('NFKC').trim();
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > total) {
      node('feedback').textContent = '请输入 1 到 ' + total + ' 之间的整数页码。';
      field.focus();
      return;
    }
    node('feedback').textContent = '';
    navigate(Number(value));
    focusOriginalInCompactView();
  };
  // The lookup has already extracted pages in the public edition. In service mode
  // create the local index only when the reader explicitly searches the original.
  async function pageTexts() {
    if (localText.has(active.file)) return localText.get(active.file);
    if (total > 500) throw Error('全文查找支持最多 500 页，可通过页码定位。');
    const texts = [];
    let length = 0;
    for (let i = 0; i < total; i++) {
      let source = active.pages?.[i]?.join(' ') ?? lines?.[i];
      if (source == null) {
        if (!dialog.open) return [];
        const page = await doc.getPage(i + 1);
        try {
          const content = await page.getTextContent();
          source = content.items.map(item => item.str || '').join(' ');
        } finally { page.cleanup(); }
      }
      const text = compactText(source);
      length += text.length;
      if (length > 3_000_000) throw Error('全文字数超过查找上限，可通过页码定位。');
      texts.push(text);
    }
    if (dialog.open) localText.set(active.file, texts);
    return texts;
  }
  function clearMatches() {
    passages.clear();
    updateMatch();
    const hit=node('text').querySelector('mark');
    if (hit) hit.replaceWith(hit.textContent);
    node('matches').hidden = true;
    node('matches').replaceChildren();
    node('feedback').textContent = '';
  }
  let suggested=false;
  function offerTerms() {
    const query=compactText(node('keyword').value),group=originalTermsFor(query);
    const buttons=node('term-buttons');
    suggested=false;
    buttons.replaceChildren();
    node('term-options').hidden=!group;
    if (!group) return;
    node('term-hint').textContent='“'+query+'”的英文行名。'+group[2];
    for (const term of group[1]) {
      const button=document.createElement('button');
      button.type='button';
      button.textContent=term;
      button.lang='en';
      button.onclick=()=>{
        node('keyword').value=term;
        suggested=true;
        node('search-form').requestSubmit();
      };
      buttons.append(button);
    }
  }
  node('keyword').oninput = () => { searchId++; clearMatches();offerTerms(); };
  node('keyword').onkeydown = event => {
    if (event.key==='Escape' && !event.isComposing) {event.preventDefault();dialog.close();}
  };
  node('search-form').onsubmit = async event => {
    event.preventDefault();
    const id = ++searchId;
    clearMatches();
    const needle = compactText(node('keyword').value);
    if (!needle) {
      node('feedback').textContent = '请输入要查找的原文关键词。';
      node('keyword').focus();
      return;
    }
    node('feedback').textContent = '正在查找本机原文…';
    try {
      const texts = await (indexing ??= pageTexts());
      if (!dialog.open || id !== searchId) return;
      // Once the user has searched, show only alternatives actually found in this file.
      const buttons=[...node('term-buttons').children];
      if (buttons.length) {
        const activeButton=buttons.find(button=>button===document.activeElement);
        const available=buttons.filter(button=>{
          const term=RegExp(escapeTerm(button.textContent),'iu');
          return texts.some(text=>term.test(text));
        });
        for (const button of buttons) button.hidden=!available.includes(button);
        node('term-options').hidden=!available.length;
        if (activeButton?.hidden) (available[0] || node('keyword')).focus({preventScroll:true});
      }
      // Literal phrase matching. Each result is a page, and never a verified answer.
      const literal = RegExp(escapeTerm(needle), 'iu');
      const options = [],headed=[];
      for (const [i,text] of texts.entries()) {
        const found = literal.exec(text);
        if (!found) continue;
        const left = Math.max(0, found.index - 16);
        const right = Math.min(text.length, found.index + found[0].length + 25);
        const excerpt = (left ? '…' : '') + text.slice(left,right) + (right < text.length ? '…' : '');
        const begin=Math.max(0,found.index-80),end=Math.min(text.length,found.index+found[0].length+100);
        passages.set(i+1,(begin?'…':'')+text.slice(begin,end)+(end<text.length?'…':''));
        const heading=financialSearchHeading(text,needle);
        const option=new Option('第 ' + (i + 1) + ' 页 · ' + (heading ? heading+' · ' : '') + excerpt,String(i+1));
        options.push(option);
        if (heading) headed.push(option);
      }
      if (!options.length) {
        node('feedback').textContent = !node('term-options').hidden
          ? '未找到这个词。可选择上方在本文件出现的英文原词。'
          : '未找到这个词。可缩短关键词，或改用报告原文的写法。';
        return;
      }
      const select = node('matches');
      const placeholder = new Option('选择一个匹配页','');
      if (headed.length && headed.length<options.length) {
        const primary=document.createElement('optgroup'),rest=document.createElement('optgroup');
        primary.label='页首含相关报表标题';
        rest.label='其他匹配页';
        primary.append(...headed);
        rest.append(...options.filter(option=>!headed.includes(option)));
        select.replaceChildren(placeholder,primary,rest);
      } else select.replaceChildren(placeholder,...options);
      select.hidden = false;
      node('feedback').textContent = (suggested?'查找“'+needle+'”。':'')+'共找到 ' + options.length + ' 个匹配页。';
      const target = headed.find(option=>Number(option.value)===current) || headed[0] || options.find(option => Number(option.value) >= current) || options[0];
      show(Number(target.value));
    } catch (error) {
      indexing = null;
      if (dialog.open && id === searchId) node('feedback').textContent =
        /^全文/.test(error.message) ? error.message : '暂时无法查找全文，仍可按页码核对。';
    }
  };
  node('matches').onchange = () => { if (node('matches').value) show(Number(node('matches').value)); };
  node('zoom').onclick = () => {
    enlarged = !enlarged;
    node('zoom').setAttribute('aria-pressed', String(enlarged));
    node('zoom').textContent = enlarged ? '适应宽度' : '放大原页';
    show(current);
    focusOriginalInCompactView();
  };
  node('text-mode').onclick=()=>{
    readingText=!readingText;
    node('text-mode').setAttribute('aria-pressed',String(readingText));
    node('text-mode').textContent=readingText?'返回原页':'阅读文字';
    show(current);
    focusOriginalInCompactView();
  };
  // A page rasterized in portrait needs a fresh render after a rotation or resize.
  let bodyWidth = 0, resizeTimer;
  const resize = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (bodyWidth && Math.abs(width - bodyWidth) > 2 && isPDF && total) {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (dialog.open) show(current); },100);
    }
    bodyWidth = width;
  });
  resize.observe(node('body'));
  dialog.addEventListener('close', () => {
    compactViewport.removeEventListener('change',placeReadingOptions);
    scanReview?.close();
    renderId++;
    unbind?.();
    resize.disconnect();
    clearTimeout(resizeTimer);
    rendered?.cancel();
    task?.destroy().catch(() => {});
    dialog.remove();
  }, {once:true});
  controls();
  dialog.showModal();
  if (scan && isPDF && bindQuote && active.identity?.sha256) startScan();
  if (search) {
    dialog.querySelector('.source-tools').open=true;
    node('keyword').focus();
  }
  (async () => {
    try {
      if (isPDF) {
        const {pdfEngine,openedPDF} = await import('./pdf-runtime.mjs');
        const pdfjs = await pdfEngine();
        if (!dialog.open) return;
        const data = await active.file.arrayBuffer();
        if (!dialog.open) return;
        task = pdfjs.getDocument({data, isEvalSupported:false, useSystemFonts:true});
        doc = await openedPDF(task);
        total = doc.numPages;
      } else {
        const bytes = await active.file.arrayBuffer();
        lines = new TextDecoder('utf-8', {fatal:true}).decode(bytes).split('\f');
        total = lines.length;
      }
      if (!dialog.open) return;
      if (citedPage > total) throw Error();
      await show(initialPage);
      if (isPDF && dialog.open) void loadOutline(doc);
    } catch(error) {
      if (dialog.open) {
        total = 0;
        controls();
        node('position').textContent = '原页不可用';
        node('notice').textContent = error?.code==='PDF_RUNTIME_UNAVAILABLE'
          ? 'PDF 阅读组件尚未就绪。请联网后重新打开原页，或选择单独打开 PDF。'
          : (citedPage?'无法显示这处引用的原页。请对照引用文字和原文件。':'无法显示这份原件。请核对文件格式、密码或重新选择文件。');
      }
    }
  })();
}
