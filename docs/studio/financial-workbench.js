'use strict';

(() => {
  const {byId: $, el, service, searchScore, tokens} = Studio;
  const noEvidence = '没有定位到可直接回答这道问题的原表数值。';
  const byteLimit = 15 * 1024 * 1024;
  const localPDFLimit = 32 * 1024 * 1024;
  const statusLabels = {
    source_earnings_cell: '已定位原表数值',
    reviewed_evidence: '已找到资料依据',
    not_yet_disclosed: '所问期间尚未结束',
    insufficient_evidence: '现有资料证据不足',
    cited_draft: '有原文引用，待核对',
    tool_timeout: '查证超时',
    source_table: '已定位原表数值',
    computed_comparison: '按原表两期数值计算',
    cashflow_calculation: '按所选现金流口径计算',
    matching_excerpt: '相关原文',
    manual_passage: '原文摘录 · 待核对',
  };
  const say = (id, value) => { $(id).textContent = value; };
  let source = null;
  let ocr = null;
  let suggestion = null;
  let displayedResult = null;
  let lead = null;
  let leadFiling = null;
  let lastAnswer = null;
  let busy = false;
  let queryTask = null;
  const draftKey = 'finance.question.v1:' + location.pathname;
  const questionBox = $('report-question');
  let waitingDraft = null;
  let draftRevision = 0;
  let editedQuestion = false;
  let privatePrompt = false;

  function draftNotice(message='', discard=false) {
    if ($('question-draft-hint').textContent !== message) say('question-draft-hint',message);
    $('question-draft-notice').hidden = !message;
    $('question-draft-discard').hidden = !discard;
  }
  function removeStoredQuestion() {
    try { sessionStorage.removeItem(draftKey); } catch {}
  }
  function forgetQuestion(restricted=false) {
    ++draftRevision;
    editedQuestion = false;
    privatePrompt = restricted;
    waitingDraft = null;
    removeStoredQuestion();
    draftNotice();
  }
  function saveQuestion() {
    const text = questionBox.value;
    if (!text.trim()) { forgetQuestion(); return; }
    waitingDraft = null;
    editedQuestion = true;
    const active = source;
    if (privatePrompt || lead || active?.originalUrl || active?.excerpt || active?.publicURL) {
      forgetQuestion(true);
      editedQuestion = true;
      return;
    }
    const revision = ++draftRevision;
    function write() {
      if (revision !== draftRevision || active !== source) return;
      const file = active?.identity?.sha256 || '';
      if (active && !file) { draftNotice('当前浏览器无法关联原件，刷新前请保留问题。'); return; }
      try {
        sessionStorage.setItem(draftKey,JSON.stringify({text,file}));
        draftNotice(file ? '本标签已暂存问题。刷新后请重新添加同一份财报。' : '本标签已暂存问题，刷新后可继续。');
      } catch { draftNotice('当前浏览器无法暂存问题，刷新前请保留文字。'); }
    }
    if (!active || active.identity) { write(); return; }
    // Drop the unattached copy immediately, before associating the draft with a file.
    removeStoredQuestion();
    draftNotice('正在关联原件，完成后可恢复问题。');
    Promise.resolve(identifySource(active)).then(write);
  }
  function resumeQuestion() {
    try {
      // A newly opened tab may inherit a copy of its opener’s sessionStorage.
      if (performance.getEntriesByType('navigation')[0]?.type !== 'reload') { removeStoredQuestion(); return; }
      const data = JSON.parse(sessionStorage.getItem(draftKey));
      if (!data || typeof data.text !== 'string' || !data.text.trim() || data.text.length > questionBox.maxLength ||
          typeof data.file !== 'string' || (data.file && !/^[a-f0-9]{64}$/.test(data.file))) { removeStoredQuestion(); return; }
      if (data.file) {
        waitingDraft = data;
        draftNotice('本标签有未提交的问题。重新添加上次的财报后可恢复。',true);
      } else {
        questionBox.value = data.text;
        editedQuestion = true;
        updateExample();
        draftNotice('已恢复本标签上次未提交的问题。',true);
      }
    } catch { removeStoredQuestion(); }
  }
  async function attachQuestion(active) {
    const pending = waitingDraft;
    if (!pending) { if (editedQuestion) saveQuestion(); return; }
    const revision = ++draftRevision;
    await identifySource(active);
    if (revision !== draftRevision || source !== active || waitingDraft !== pending) return;
    if (active.identity?.sha256 !== pending.file) {
      forgetQuestion();
      draftNotice('所选原件与草稿不匹配，已开始新的提问。');
      return;
    }
    questionBox.value = pending.text;
    saveQuestion();
    draftNotice('原件已匹配，已恢复本标签的问题。',true);
    updateExample();
  }
  $('question-draft-discard').onclick = () => {
    questionBox.value = '';
    questionBox.dispatchEvent(new Event('input',{bubbles:true}));
    questionBox.focus();
  };
  questionBox.addEventListener('beforeinput',event=>{
    // Selecting and replacing an entire image/news prompt starts a new handwritten question.
    if (event.inputType?.startsWith('insert') && questionBox.selectionStart === 0 &&
        questionBox.selectionEnd === questionBox.value.length) privatePrompt = false;
  });
  $('query-stop').onclick = () => {
    if (!queryTask) return;
    $('query-stop').disabled = true;
    queryTask.abort();
  };
  const publicExcerpts = {
    alphabet: {company:'Alphabet',title:'2024 财年业绩公告',metric:'营业收入',unit:'百万美元',page:5,
      pdf:'https://s206.q4cdn.com/479360582/files/doc_financials/2024/q4/2024q4-alphabet-earnings-release.pdf'},
    tencent: {company:'腾讯控股',title:'2024 年报',metric:'净利润',unit:'百万元人民币',page:124,
      pdf:'https://static.www.tencent.com/uploads/2025/04/08/1132b72b565389d1b913aea60a648d73.pdf'},
    xiaomi: {company:'小米集团',title:'2024 年报',metric:'营业收入',unit:'千元人民币',page:230,
      pdf:'https://www1.hkexnews.hk/listedco/listconews/sehk/2025/0424/2025042401119.pdf'},
  };
  function showFilingChoice() {
    const filing = publicExcerpts[$('filing-company').value];
    say('filing-title',filing.title);
    say('filing-scope','合并利润表摘录 · 2023、2024 年度栏 · '+filing.unit);
    $('filing-official').href=filing.pdf+'#page='+filing.page;
    say('filing-official','官方 PDF 第 '+filing.page+' 页 ↗');
    say('report-example','查 2024 年'+(filing.metric==='净利润'?'集团净利润':filing.metric)+' →');
  }
  $('filing-company').onchange=showFilingChoice;
  showFilingChoice();
  function updateExample() {
    $('report-example').hidden = Boolean(source || ocr || $('report-question').value.trim());
    $('public-filing-choice').hidden = Boolean(!leadFiling || source || ocr);
  }
  const localHost = location.hostname === 'localhost' || location.hostname==='[::1]' || /^127(?:\.\d{1,3}){3}$/.test(location.hostname);
  const serviceAllowed = () => service && $('service-enabled').checked;
  $('service-enabled').checked = service && localHost;
  $('service-mode-open').hidden = $('service-mode-field').hidden = !service;
  say('report-runtime', service ? (localHost?'本机服务':'站点服务') : '浏览器版');
  function describeMode() {
    say('report-runtime-note',!service ? '文件在此浏览器内读取，可查年度、季度和同比，也可直接核对原页。' :
      serviceAllowed() ? '先在浏览器查原表。需要进一步查证时，可发送资料至 '+location.host+'。' :
      '当前仅在此浏览器查证，所选文件和问题保留在本设备。');
  }
  describeMode();
  $('service-enabled').onchange = describeMode;
  $('service-mode-open').onclick = () => {
    $('service-mode-field').closest('details').open=true;
    $('service-enabled').focus();
  };
  say('report-capability', service
    ? '原表查数、已支持的计算和截图识别在本机完成。启用站点服务后，接收的资料可能保存在服务端，模型由站点配置。'
    : '资料在浏览器内处理。可查格式明确的财务表格或搜索原文。');
  $('report-published-field').hidden = !service;
  if (!service) {
    const instructions = el('a', '本机运行说明');
    instructions.href = 'https://github.com/shuboyu0520/report-evidence-workbench#run-reader';
    $('report-capability').append(' ', instructions);
  }

  const jackson = {company:'Jackson',year:'2024',size:1535980,fileName:'Jackson-FY2024.pdf',
    sha256:'1413447728c8b6f40c7f88d4e1ca857196d1c49a6c7f7d62eb3607f0dd4bc3a3',
    url:'https://s202.q4cdn.com/231638402/files/doc_financials/2024/ar/2024-Annual-Report-to-Shareholders.pdf'};
  const visa = {company:'Visa',year:'2024',size:7220580,fileName:'Visa-FY2024.pdf',
    sha256:'611f5ac2eca8e5843120804d8691c1951224b4926b0b535a2f9073bffea558a7',
    url:'https://s1.q4cdn.com/050606653/files/doc_financials/2024/ar/Visa-Fiscal-2024-Annual-Report.pdf'};
  function chooseLead(item) {
    lead = item;
    leadFiling = null;
    $('public-filing-fallback').hidden = true;
    updateExample();
    $('research-lead').hidden = !item;
    if (!item) return;
    $('research-article').textContent = item.title;
    $('research-article').href = item.url;
    say('research-publisher', item.source);
    // These are examples of disclosure formats. They do not connect the issuer to the news event.
    const examples = [
      [/债券利息收入/, '先看投资收益附注，确认利息是否和估值变动分开列示。',jackson,136],
      [/政府债券|国债/, '先看投资附注，区分摊余成本和公允价值两栏。',jackson,131],
      [/支付服务收入|支付结算/, '先看收入附注，区别收入分类和可报告分部。',visa,81],
    ];
    const guide = examples.find(([pattern])=>pattern.test(item.question));
    $('research-guide').hidden = !guide;
    if (guide) {
      say('research-where', guide[1]);
      const [, , filing,page] = guide;
      leadFiling = filing;
      const label = filing.company+' '+filing.year+' 年报';
      $('research-example').textContent = '参考原页 · '+label+'第 '+page+' 页 ↗';
      $('research-example').href = filing.url+'#page='+page;
      $('public-filing-read').textContent = '用 '+label+'查这个问题';
      $('public-filing-size').textContent = (filing.size/1000000).toFixed(1)+' MB · 公开 PDF';
      $('public-filing-fallback').href = filing.url;
      updateExample();
    }
  }
  $('research-unlink').onclick = () => {
    chooseLead(null);
    if (lastAnswer) showResult(lastAnswer.result, lastAnswer.active, {...lastAnswer.context,lead:null});
    $('report-question').focus();
  };

  $('public-filing-read').onclick = async () => {
    if (busy || !leadFiling || source || ocr) return;
    const filing = leadFiling, question = $('report-question').value.trim();
    const controller = new AbortController();
    const {signal} = controller;
    const timer = setTimeout(()=>controller.abort(new DOMException('读取超时','TimeoutError')),45000);
    queryTask = controller;
    lock(true);
    $('public-filing-fallback').hidden=true;
    $('query-progress').hidden=false;
    $('query-stop').disabled=false;
    $('query-pages').hidden=true;
    say('report-ask-status','正在从发行人读取 '+filing.company+' 的公开年报…');
    let ask=false;
    try {
      const {readPublicFiling} = await import('./finance-public-report.mjs');
      const {file,identity} = await readPublicFiling(filing,signal);
      if (leadFiling!==filing || source || ocr || $('report-question').value.trim()!==question) {
        say('report-ask-status','问题已更改，保留当前输入。');return;
      }
      selectSource(file,{name:filing.company+' '+filing.year+' 年报',company:filing.company});
      source.publicURL=filing.url;
      source.identity=identity;
      ask=true;
    } catch {
      if (signal.aborted && signal.reason?.name!=='TimeoutError') say('report-ask-status','已停止读取公开年报，问题已保留。');
      else {
        say('report-ask-status','未能取得已核对版本。可重试，或打开官方 PDF，下载后选择“添加财报”。');
        $('public-filing-fallback').hidden=false;
      }
    } finally {
      clearTimeout(timer);
      queryTask=null;lock(false);$('query-progress').hidden=true;
      if (controller.signal.aborted && !$('public-filing-choice').hidden) $('public-filing-read').focus();
    }
    if (ask) $('report-form').requestSubmit();
  };

  function startDailyBrief() {
    const sources = $('daily-sources');
    const retry = $('daily-retry');
    const more = $('daily-more');
    const editionDay = new Intl.DateTimeFormat('sv-SE', {
      timeZone:'Australia/Sydney', year:'numeric', month:'2-digit', day:'2-digit',
    });
    let displayedDate = '';
    let displayedIssue = '';
    let attemptedDate = '';
    let nextAttempt = 0;
    let loading = false;
    let recheckOnReconnect = false;

    async function readEdition(url, timeout) {
      const response = await fetch(url, {
        cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(timeout),
      });
      if (!response.ok) throw Error('daily feed unavailable');
      return response.json();
    }

    const editionKey = 'finance-public-edition-v1';
    function acceptable(data,today) {
      return data && ['fresh','stale'].includes(data.status) &&
        /^\d{4}-\d\d-\d\d$/.test(data.date) && data.date <= today &&
        Number.isFinite(Date.parse(data.date)) && new Date(data.date).toISOString().slice(0,10)===data.date &&
        Array.isArray(data.items) && data.items.length > 0 && data.items.length <= 3 &&
        data.items.every(item => typeof item?.question === 'string' && item.question.trim() &&
          item.question.length <= $('report-question').maxLength &&
          typeof item.title === 'string' && item.title.trim() && typeof item.source === 'string' && item.source.trim() &&
          /^https:\/\/(?:www\.hkma\.gov\.hk\/gb_chi\/news-and-media\/press-releases\/|www\.federalreserve\.gov\/newsevents\/pressreleases\/)/.test(item.url) &&
          Number.isFinite(Date.parse(item.published_at)) && editionDay.format(new Date(item.published_at))<=data.date);
    }
    function prefer(next,current) {
      return !current || next.date>current.date || (next.date===current.date && (next.status==='fresh' || current.status!=='fresh'));
    }
    function persist(data) {
      let previous;
      try {previous=JSON.parse(localStorage.getItem(editionKey));} catch { /* Replace an unreadable cache. */ }
      try {
        if (!acceptable(previous,editionDay.format(new Date())) || prefer(data,previous))
          localStorage.setItem(editionKey,JSON.stringify(data));
      } catch { /* Storage is optional. */ }
    }
    async function publicEdition(today, preview, allowLive=true) {
      let best;
      try {
        const cached = JSON.parse(localStorage.getItem(editionKey));
        if (acceptable(cached,today)) best = cached;
      } catch { /* Private browsing can disable storage. */ }
      const bundled = new URL('studio/finance-daily.json', document.baseURI);
      const live = 'https://raw.githubusercontent.com/shuboyu0520/report-evidence-workbench/finance-daily/edition.json';
      for (const url of allowLive ? [bundled,live] : [bundled]) {
        if (best?.date === today && best.status === 'fresh') break;
        if (best && !displayedDate) preview(best);
        try {
          const data = await readEdition(url, 6500);
          if (acceptable(data,today) && prefer(data,best)) best = data;
        } catch { /* Keep the newest available dated edition. */ }
      }
      if (!best) throw Error('no public edition available');
      if (allowLive) persist(best);
      return best;
    }

    async function serviceEdition(today) {
      let best,serviceWon=false;
      function offer(data,fromService) {
        if (!acceptable(data,today) || !prefer(data,best)) return;
        if (serviceWon && data.date===best.date && data.status===best.status && !fromService) return;
        best=data;serviceWon=fromService;
        displayEdition(best);
      }
      // Render a usable first issue while the local API is refreshing its official sources.
      await Promise.allSettled([
        publicEdition(today,data=>offer(data,false),false).then(data=>offer(data,false)),
        readEdition('/api/finance/daily',65000).then(data=>offer(data,true)),
      ]);
      if (!best) throw Error('no usable edition');
      persist(best);
      return {data:best,retryService:!serviceWon};
    }

    function fillQuestion(item) {
      const question = item.question;
      const input = $('report-question');
      if (busy) return;
      if (input.value.trim() && input.value.trim() !== question &&
          !window.confirm('用推荐问题替换提问框里现有的内容？')) return;
      input.value = question;
      input.dispatchEvent(new Event('input', {bubbles:true}));
      chooseLead(item);
      forgetQuestion(true);
      clearResult();
      say('report-ask-status', source ? '已填入问题，可继续编辑后查证。' : '已填入问题。请添加要核对的公司财报，再查找答案。');
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }

    function questionRow(item) {
      if (!item || typeof item.question !== 'string' || !item.question.trim() ||
          item.question.length > $('report-question').maxLength || !item.title || !item.source) return null;
      let url;
      try { url = new URL(item.url); } catch { return null; }
      const published = new Date(item.published_at);
      if (url.protocol !== 'https:' || url.username || url.password || !item.published_at ||
          !Number.isFinite(published.getTime())) return null;
      const question = item.question.trim();
      const choose = el('button', null, 'daily-question');
      choose.type = 'button';
      choose.onclick = () => fillQuestion({question,title:item.title,source:item.source,url:url.href});
      choose.append(el('span', '用此问题查财报', 'daily-use'), el('span', question));
      const heading = el('h2', null, 'news-headline');
      const article = el('a', item.title);
      article.title = item.title;
      article.href = url.href;
      article.target = '_blank';
      article.rel = 'noopener noreferrer';
      const meta = el('div', null, 'daily-origin');
      const attribution = el('span', item.source);
      const timestamp = el('time', editionDay.format(published));
      timestamp.dateTime = published.toISOString();
      timestamp.title = '发布日期（悉尼时间）';
      meta.append(attribution, timestamp);
      heading.append(article);
      const row = el('li');
      row.append(meta, heading, choose);
      return row;
    }

    function displayEdition(data) {
      if (!['fresh','stale'].includes(data.status) || !/^\d{4}-\d\d-\d\d$/.test(data.date) || !Array.isArray(data.items)) {
        throw Error('invalid daily edition');
      }
      const rows = data.items.map(questionRow).filter(Boolean);
      if (!rows.length) throw Error('empty daily edition');
      displayedDate = data.date;
      const stale = data.status === 'stale' || data.date !== editionDay.format(new Date());
      const generated = ['external','ollama'].includes(data.engine) ? 'AI 拟题' : '主题拟题';
      say('daily-edition', data.date + ' 悉尼版 · ' + generated);
      say('daily-status', stale ? '最新一期暂未取得，以下为最近可用的选题。' : '');
      const signature = JSON.stringify([data.date,data.items]);
      const oldFocus=document.activeElement;
      let nextFocus;
      if (signature!==displayedIssue) {
        const oldRow=oldFocus?.closest('#daily-list li');
        const oldURL=oldRow?.querySelector('.news-headline a')?.href;
        $('daily-list').replaceChildren(...rows);
        if (oldRow) {
          const same=rows.find(r=>r.querySelector('.news-headline a').href===oldURL);
          const selector=oldFocus.matches('button') ? '.daily-question' : '.news-headline a';
          const sameControl=same?.querySelector(selector);
          nextFocus=sameControl?.getClientRects().length ? sameControl : rows[0].querySelector(selector);
        }
        displayedIssue=signature;
      }
      $('daily-controls').hidden = false;
      more.hidden = rows.length <= 1;
      more.textContent = more.getAttribute('aria-expanded') === 'true' ? '收起其余公告' : '展开其余 ' + (rows.length - 1) + ' 条公告';
      sources.hidden = !stale;
      retry.hidden = !stale;
      if ((oldFocus===more && more.hidden) || (!stale && sources.contains(oldFocus))) {
        nextFocus=$('daily-list').querySelector('.news-headline a');
      }
      nextFocus?.focus({preventScroll:true});
      return stale;
    }

    more.onclick = () => {
      const expanded = more.getAttribute('aria-expanded') !== 'true';
      more.setAttribute('aria-expanded', String(expanded));
      $('daily-list').classList.toggle('expanded', expanded);
      more.textContent = expanded ? '收起其余公告' : '展开其余 ' + ($('daily-list').children.length - 1) + ' 条公告';
    };

    async function refresh(force = false) {
      const today = editionDay.format(new Date());
      if (document.hidden || loading || (!force && attemptedDate === today && Date.now() < nextAttempt)) return;
      attemptedDate = today;
      loading = true;
      retry.setAttribute('aria-disabled','true');
      if (displayedDate && displayedDate !== today) say('daily-status', '正在获取新一期，以下为上期选题。');
      try {
        const {data,retryService} = service ? await serviceEdition(today) : {data:await publicEdition(today,displayEdition)};
        const stale = displayEdition(data);
        nextAttempt = stale || retryService ? Date.now() + 5 * 60000 : Infinity;
      } catch {
        say('daily-status', displayedDate
          ? '更新暂时不可用，以下为上次载入的选题。'
          : '每日选题暂时不可用，可以先查看官方新闻稿。');
        sources.hidden = false;
        retry.hidden = false;
        nextAttempt = Date.now() + 5 * 60000;
      } finally {
        loading = false;
        retry.removeAttribute('aria-disabled');
        if (recheckOnReconnect) {
          recheckOnReconnect=false;
          if (nextAttempt!==Infinity) {
            nextAttempt=0;
            void refresh(true);
          }
        }
      }
    }
    retry.onclick = () => refresh(true);
    document.addEventListener('visibilitychange', () => refresh());
    window.addEventListener('pageshow', () => refresh());
    window.addEventListener('online', () => {
      if (loading) recheckOnReconnect=true;
      else void refresh(true);
    });
    window.setInterval(() => refresh(), 60_000);
    refresh();
  }
  startDailyBrief();

  function lock(value) {
    busy = value;
    for (const id of ['metric-discover','metric-period','metric-name','metric-use','metric-original']) $(id).disabled=value;
    for (const id of ['report-file', 'report-photo', 'question-photo',
      'report-remove', 'report-ask', 'report-example', 'filing-company', 'report-clarify', 'report-apply', 'report-ocr-use', 'daily-controls', 'research-unlink','public-filing-read','service-enabled']) {
      $(id).disabled = value;
    }
    $('report-ask').setAttribute('aria-busy', String(value));
  }

  function clearSuggestion() {
    suggestion = null;
    $('report-suggestion').hidden = true;
    say('report-clarify-status', '');
    updateExample();
  }

  function clearResult() {
    lastAnswer = null;
    displayedResult = null;
    $('report-compare').hidden=true;
    $('report-compare').onclick=null;
    window.FinanceNotebook?.setCurrent(null);
    $('report-answer-card').hidden = true;
    $('report-answer').hidden = true;
    $('report-evidence').hidden = true;
    $('report-copy').hidden = true;
    $('report-answer').replaceChildren();
    $('report-citations').replaceChildren();
    say('report-ask-status', '');
    say('report-copy-status', '');
  }

  function clearOCR() {
    if (ocr) URL.revokeObjectURL(ocr.url);
    ocr = null;
    $('report-ocr-image').removeAttribute('href');
    $('report-ocr-review').hidden = true;
    $('report-ocr-text').value = '';
    updateExample();
  }

  function releaseSource() {
    if (!source) return;
    $('scan-recovery').hidden=true;
    $('scan-page').replaceChildren();
    $('metric-tools').hidden=true;
    $('metric-panel').hidden=true;
    $('metric-discover').setAttribute('aria-expanded','false');
    $('metric-choices').hidden=true;
    $('metric-original').hidden=true;
    $('metric-period').replaceChildren();
    $('metric-name').replaceChildren();
    say('metric-status','');
    document.getElementById('source-viewer')?.close();
    if (source.excerpt && questionBox.value.trim() === source.suggestedQuestion) questionBox.value = '';
    URL.revokeObjectURL(source.url);
    if (source.originalUrl) URL.revokeObjectURL(source.originalUrl);
    source = null;
    $('report-source-image').removeAttribute('href');
    $('report-source-image').hidden = true;
  }

  async function readOriginal(search) {
    const active=source;
    if (!active || active.excerpt) return;
    try {
      const {openSourcePage}=await import('./source-page-viewer.mjs');
      await identifySource(active);
      if (source===active) openSourcePage(active,null,[],{search,bindQuote:readerClip(active)});
    } catch {say('report-source-status','原文阅读器暂时不可用，可重新打开。');}
  }
  $('report-view-source').onclick=()=>readOriginal(false);
  $('report-find-source').onclick=()=>readOriginal(true);
  $('scan-open').onclick=async()=>{
    const active=source, page=Number($('scan-page').value);
    if (!active?.imagePages?.includes(page) || busy) return;
    try {
      const {openSourcePage}=await import('./source-page-viewer.mjs');
      await identifySource(active);
      if (source!==active) return;
      if (!active.identity?.sha256) say('report-source-status','当前浏览器无法确认原文件指纹。可打开原页查看；请在 HTTPS 或本机入口保存带出处的摘录。');
      openSourcePage(active,page,[],{scan:true,bindQuote:readerClip(active)});
    } catch {say('report-source-status','原文阅读器暂时不可用，可重新打开。');}
  };
  function offerImagePages(active) {
    if (!active.imagePages?.length || source!==active) return;
    if (!$('scan-page').options.length) {
      $('scan-page').replaceChildren(...active.imagePages.map(p=>new Option('第 '+p+' 页',p)));
    }
    say('scan-hint',active.imagePages.length===active.pages.length?'这份 PDF 没有可检索的正文。选一页对照图像，可在本机识别或手工摘录。':
      '有 '+active.imagePages.length+' 页没有可检索的正文。若所需内容在这些页，可选一页对照图像。');
    $('scan-recovery').hidden=false;
  }

  function selectSource(file, {name = file.name, company = '', period = '', originalImage = null, excerpt = null, pasted = false} = {}) {
    if(pasted && source)forgetQuestion(true);
    else if (source && !lead && !waitingDraft && questionBox.value && (editedQuestion || privatePrompt)) {
      const fileHash = source.identity?.sha256;
      if (fileHash && editedQuestion && !privatePrompt) {
        waitingDraft = {file:fileHash,text:questionBox.value};
        ++draftRevision;
        editedQuestion = false;
      } else forgetQuestion();
      questionBox.value = '';
    }
    releaseSource();
    source = {file, name, excerpt, url: URL.createObjectURL(file),
      originalUrl: originalImage ? URL.createObjectURL(originalImage) : null, pages: null};
    $('report-source').hidden = false;
    say('report-remove',excerpt?'更换公开财报':'移除');
    $('report-view-source').hidden=Boolean(excerpt);
    $('report-view-source').textContent=originalImage ? '阅读核对文字' : '阅读原件';
    $('report-source-fields').hidden = Boolean(excerpt);
    $('report-source-fields').open = false;
    say('report-file-label', '更换财报');
    say('report-source-name', name);
    say('report-source-meta', excerpt ? '第 ' + excerpt.page + ' 页年度栏摘录 · 2023、2024 财年' :
      (originalImage ? '已核对的截图文字' : (file.name.toLowerCase().endsWith('.pdf') ? 'PDF' : 'TXT')));
    if (source.originalUrl) {
      $('report-source-image').href = source.originalUrl;
      $('report-source-image').hidden = false;
    }
    $('report-company').value = (company || (pasted?'':name.replace(/\.[^.]+$/, ''))).slice(0, 100);
    $('report-period').value = period;
    $('report-published').value = '';
    say('report-source-status', service && file.size>byteLimit ? '这份较大的 PDF 将只在本浏览器查证。' : '');
    clearSuggestion();
    clearResult();
    clearOCR();
    void attachQuestion(source);
  }

  $('report-example').onclick = async () => {
    if (busy || source || ocr || $('report-question').value.trim()) return;
    const id=$('filing-company').value, filing=publicExcerpts[id];
    const name=id+'-2024-income.txt', official=filing.pdf+'#page='+filing.page;
    lock(true);
    say('report-ask-status','正在读取'+filing.company+'的合并利润表摘录…');
    try {
      const response = await fetch(new URL('studio/'+name, document.baseURI));
      if (!response.ok) throw Error();
      const text = await response.text();
      const original = /^原始公告：(https:\/\/[^\s]+#page=(\d+))\s*$/m.exec(text);
      if (!original || original[1] !== official) throw Error();
      if ($('report-question').value.trim()) { say('report-ask-status', ''); return; }
      selectSource(new File([text],name,{type:'text/plain;charset=utf-8'}),
        {name:filing.company+' · 合并利润表',company:filing.company,period:'2024 财年',
          excerpt:{url:official,page:filing.page}});
      source.suggestedQuestion=filing.company+' 2024 年合并'+filing.metric+'是多少？';
      questionBox.value=source.suggestedQuestion;
    } catch {
      say('report-ask-status', '财报摘录暂时无法读取，可重试或添加自己的财报。');
      return;
    } finally { lock(false); }
    $('report-form').requestSubmit();
  };

  $('report-remove').onclick = () => {
    const publicExcerpt=Boolean(source?.excerpt);
    if (!lead && (editedQuestion || waitingDraft || !publicExcerpt && questionBox.value)) { questionBox.value = ''; forgetQuestion(); }
    releaseSource();
    $('report-source').hidden = true;
    $('report-source-fields').hidden = true;
    say('report-file-label', '添加财报');
    $('report-file').value = '';
    clearSuggestion();
    clearResult();
    clearOCR();
    say('report-source-status', '');
    $(publicExcerpt?'filing-company':'report-file').focus();
  };

  function chooseReport(file) {
    const pdf=/\.pdf$/i.test(file.name);
    let problem='';
    if (!pdf && !/\.txt$/i.test(file.name)) problem='请选择 PDF 或 UTF-8 TXT；图片可用「添加截图」。';
    else if (!file.size) problem='所选文件为空，请重新选择。';
    else if (file.size>(pdf?localPDFLimit:byteLimit)) problem=pdf
      ? '这份 PDF 超过 32 MiB。可仅另存所需章节，或添加相关页截图。' : 'TXT 超过 15 MiB。可仅保留所需章节。';
    if (problem) {
      say('report-source-status',problem+(source?' 当前仍选择“'+source.name+'”。':''));
      return;
    }
    selectSource(file);
    $('metric-tools').hidden=false;
    $('report-question').focus();
  }

  async function takePhoto(file, target, pasted=false) {
    const status = target === 'report' ? 'report-source-status' : 'report-clarify-status';
    if (!file.size || file.size > byteLimit || !/\.(?:jpe?g|png|webp)$/i.test(file.name)) {
      say(status, '请选择 15 MiB 以内的 JPG、PNG 或 WebP 图片。');
      return;
    }
    clearOCR();
    clearSuggestion();
    lock(true);
    say(status, '正在加载图片识别…');
    try {
      const text = await DocumentOCR.recognize(file, percent => {
        if (percent !== null) say(status, '正在识别图片 ' + percent + '%…');
      });
      if (!text) throw Error('图片里没有读到文字。请试试光线充足、文字清晰的图片。');
      ocr = {target, file, url:URL.createObjectURL(file), pasted};
      updateExample();
      $('report-ocr-image').href = ocr.url;
      say('report-ocr-label', target === 'report' ? '核对截图文字和数值' : '核对识别出的问题');
      $('report-ocr-text').value = text.slice(0, 40000);
      $('report-ocr-review').hidden = false;
      say(status, text.length > 40000 ? '已读取前 40,000 个字符，请核对后使用。' : '核对识别出的文字，再确认使用。');
      $('report-ocr-text').focus();
    } catch (error) {
      say(status, error.message || '图片识别失败，请换一张图片。');
    } finally { lock(false); }
  }

  function handleFileChoice(id, action) {
    $(id).onchange = event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file && !busy) action(file);
    };
  }
  handleFileChoice('report-file', chooseReport);
  handleFileChoice('report-photo', file => takePhoto(file, 'report'));
  handleFileChoice('question-photo', file => takePhoto(file, 'question'));
  Studio.onImagePaste?.(questionBox,file=>{
    if(busy){say('report-source-status','请等当前操作结束，再粘贴截图。');return;}
    if(ocr){say('report-source-status','还有一张截图在校对。请先使用或取消当前校对，再粘贴新图。');return;}
    takePhoto(file,'report',true);
  },message=>say('report-source-status',message));

  const drop = $('report-question-panel');
  drop.ondragover = event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
    drop.classList.toggle('is-dragging', !busy);
  };
  drop.ondragleave = event => {
    if (!drop.contains(event.relatedTarget)) drop.classList.remove('is-dragging');
  };
  drop.ondrop = event => {
    const files = event.dataTransfer.files;
    if (!files.length) return;
    event.preventDefault();
    drop.classList.remove('is-dragging');
    if (busy) return;
    if (files.length !== 1) {
      say('report-source-status', '每次拖入一份财报或一张截图。');
      return;
    }
    const [file] = files;
    if (/\.(?:jpe?g|png|webp)$/i.test(file.name)) takePhoto(file, 'report');
    else chooseReport(file);
  };
  $('report-ocr-cancel').onclick = () => {
    if (ocr) say(ocr.target === 'report' ? 'report-source-status' : 'report-clarify-status', '');
    clearOCR();
  };
  $('report-ocr-use').onclick = () => {
    if (!ocr) return;
    const text = $('report-ocr-text').value.trim();
    const status = ocr.target === 'report' ? 'report-source-status' : 'report-clarify-status';
    if (!text) { say(status, '请补充文字后使用。'); return; }
    if (ocr.target === 'question') {
      if (text.length > 800) { say(status, '请将问题缩短到 800 个字符以内。'); return; }
      $('report-question').value = text;
      forgetQuestion(true);
      editedQuestion = true;
      chooseLead(null);
      clearOCR();
      clearSuggestion();
      clearResult();
      $('report-question').focus();
    } else {
      const name = ocr.file.name;
      const replace=Boolean(ocr.pasted && source);
      if(replace && !window.confirm('用核对后的截图替换当前财报资料？提问框里的文字会保留。'))return;
      selectSource(new File([text], name.replace(/\.[^.]+$/, '') + '.txt', {type:'text/plain;charset=utf-8'}), {name, originalImage:ocr.file,pasted:ocr.pasted});
      $('report-question').focus();
    }
  };

  for (const id of ['report-question', 'report-company', 'report-period', 'report-published']) {
    $(id).addEventListener('input', () => {
      if (id === 'report-question' && lead && !$(id).value.includes(lead.question)) chooseLead(null);
      if (id === 'report-question') saveQuestion();
      clearSuggestion();
      clearResult();
    });
  }

  function forContext() {
    return {
      question: $('report-question').value.trim(),
      company: source ? $('report-company').value.trim() : '',
      period: source ? $('report-period').value.trim() : '',
    };
  }

  function suggestLocally({question, company, period}) {
    const missing = [];
    let updated = question;
    if (!company && !source) missing.push('公司或资料名称');
    if (!/(?:20\d{2}|第[一二三四1-4]季度|上半年|下半年|本季度|全年)/.test(updated)) {
      if (period) updated = period + '，' + updated;
      else missing.push('年度或季度');
    }
    if (/收入|营收|利润|现金流/.test(updated) && !/合并|集团|分部|归母/.test(updated)) {
      missing.push('合并、分部或归母口径');
    }
    if (!/原文|出处|来源|引文/.test(updated) && updated.length < 770) updated += ' 请给出报告期、单位和原文出处。';
    return {question:updated.slice(0, 800), missing, engine:'rules'};
  }

  async function jsonRequest(path, options) {
    const res = await fetch(new URL('../' + path, location.href), options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = Error(typeof data.detail === 'string' ? data.detail : '请求未完成（' + res.status + '）。');
      error.status = res.status;
      throw error;
    }
    return data;
  }

  function postJSON(path, body, signal) {
    return jsonRequest(path, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body), signal});
  }

  $('report-clarify').onclick = async () => {
    const context = forContext();
    clearSuggestion();
    if (!context.question) { say('report-clarify-status', '先写下想了解的财报问题。'); $('report-question').focus(); return; }
    lock(true);
    say('report-clarify-status', '正在整理你的问题…');
    try {
      let result = suggestLocally(context);
      if (serviceAllowed()) {
        try {
          const candidate = await postJSON('reports/clarify', context,AbortSignal.timeout(8000));
          if (typeof candidate?.question==='string' && candidate.question.trim() && candidate.question.length<=800 &&
              (!candidate.missing || (Array.isArray(candidate.missing) && candidate.missing.every(v=>typeof v==='string')))) result=candidate;
        } catch { /* The local suggestion is already available. */ }
      }
      if (forContext().question !== context.question || forContext().company !== context.company || forContext().period !== context.period) return;
      if (!result.question || typeof result.question !== 'string') result = suggestLocally(context);
      // A generated prefix such as "FY2024-final:" is a file label, not part of the reader's question.
      const addedPrefix=context.company && !context.question.includes(context.company) &&
        (result.question.startsWith(context.company+'：') || result.question.startsWith(context.company+':'));
      suggestion=addedPrefix?result.question.slice(context.company.length+1).trim():result.question;
      say('report-suggestion-title', ['ollama','external'].includes(result.engine) ? 'AI 助手建议' : '问题整理建议');
      say('report-missing', result.missing?.length ? '建议确认：' + result.missing.join('、') : '核对建议后，可以继续编辑。');
      say('report-suggested-question', suggestion);
      $('report-suggestion').hidden = false;
      say('report-clarify-status', '');
    } finally { lock(false); }
  };

  $('report-apply').onclick = () => {
    if (!suggestion) return;
    $('report-question').value = suggestion;
    saveQuestion();
    clearSuggestion();
    clearResult();
    $('report-question').focus();
  };

  function identifySource(active,bytes) {
    if (active.identity || active.excerpt || active.originalUrl) return null;
    active.identityTask ??= import('./finance-original.mjs')
      .then(({fingerprint})=>fingerprint(active.file,bytes))
      .then(identity=>{active.identity=identity;}).catch(()=>{});
    return active.identityTask;
  }

  async function readPages(active, signal) {
    if (active.pages) return active.pages;
    const buffer = await active.file.arrayBuffer();
    signal.throwIfAborted();
    // PDF.js can transfer its buffer to a worker. Let Web Crypto read its bytes first.
    await identifySource(active,buffer);
    signal.throwIfAborted();
    if (active.file.name.toLowerCase().endsWith('.txt')) {
      let text;
      try { text = new TextDecoder('utf-8', {fatal:true}).decode(buffer); }
      catch { throw Error('请将 TXT 保存为 UTF-8 后重试。'); }
      const pages = text.split('\f').map(page => page.split(/\r?\n/).map(line => line.trim()).filter(Boolean));
      if (text.length > 3_000_000 || pages.length > 500) throw Error('文档过长，请仅导入需要的章节。');
      active.pages = pages;
    } else {
      const {pdfEngine,openedPDF} = await import('./pdf-runtime.mjs');
      const pdfjs = await pdfEngine();
      const {indexAnnualPage,linkAnnualCurrency} = await import('./financial-annual.mjs');
      const {indexCashflowPage} = await import('./financial-cashflow.mjs');
      const {indexStatementPassages}=await import('./finance-statement-pages.mjs');
      const {indexQuarterPage, quarterContext} = await import('./financial-quarterly.mjs');
      const task = pdfjs.getDocument({data:new Uint8Array(buffer), isEvalSupported:false, useSystemFonts:true});
      let closing;
      const stop = () => (closing ??= task.destroy().catch(() => {}));
      signal.addEventListener('abort', stop, {once:true});
      try {
        signal.throwIfAborted();
        const pdf = await openedPDF(task);
        if (pdf.numPages > 500) throw Error('最多支持 500 页。');
        const pages = [];
        const tables = [];
        const quarterTables = [];
        const cashTables = [];
        const statementPages = [];
        let count = 0;
        for (let index = 1; index <= pdf.numPages; index++) {
          signal.throwIfAborted();
          const progress = $('query-pages');
          progress.hidden = false;
          progress.max = pdf.numPages;
          progress.value = index - 1;
          if (index === 1 || index === pdf.numPages || index % Math.ceil(pdf.numPages / 10) === 0) {
            say('report-ask-status', '正在读取原表，第 ' + index + ' / ' + pdf.numPages + ' 页…');
          }
          const page = await pdf.getPage(index);
          const result = await page.getTextContent();
          const statementPage=page.rotate===0 && indexStatementPassages(result.items,index,page.view);
          if (statementPage) statementPages.push(statementPage);
          const table = page.rotate === 0 && indexAnnualPage(result.items, index);
          if (table) tables.push(table);
          const quarterTable = page.rotate === 0 && indexQuarterPage(result.items, index);
          if (quarterTable) quarterTables.push(quarterTable);
          const cashTable = page.rotate === 0 && indexCashflowPage(result.items, index);
          if (cashTable?.facts.length) cashTables.push(cashTable);
          const lines = [];
          let line = '';
          for (const item of result.items) {
            if (!('str' in item)) continue;
            line += item.str + ' ';
            if (item.hasEOL) { lines.push(line.trim()); line = ''; }
          }
          if (line.trim()) lines.push(line.trim());
          count += lines.reduce((total, value) => total + value.length, 0);
          if (count > 3_000_000) throw Error('文档过长，请仅导入需要的章节。');
          pages.push(lines);
          page.cleanup();
        }
        signal.throwIfAborted();
        active.pages = pages;
        linkAnnualCurrency(tables,pages);
        active.annualTables = tables;
        active.quarterTables = quarterTables;
        active.cashTables = cashTables;
        active.statementPages = statementPages;
        if (quarterTables.length) active.quarterContext = quarterContext(pages);
      } finally {
        signal.removeEventListener('abort', stop);
        await stop();
      }
    }
    if (/\.pdf$/i.test(active.file.name)) {
      active.imagePages=active.pages.flatMap((lines,i)=>{
        const text=lines.join(' ').trim();
        return !text || /^(?:page\s*)?[-–—]?\s*\d{1,4}\s*[-–—]?$/i.test(text)?[i+1]:[];
      });
    } else if (!active.pages.some(page => page.some(line => line.trim()))) {
      active.pages = null;
      throw Error('没有读到文字。扫描版 PDF 可截取相关页，再上传截图识别。');
    }
    return active.pages;
  }


  function updateMetricAction() {
    const text=$('report-question').value.trim();
    say('metric-use',text && text!==$('metric-name').value?'替换当前问题并查证':'查这个指标');
  }
  function renderMetricNames() {
    const records=source?.metricChoices || [];
    const matching=records.filter(item=>item.period===$('metric-period').value);
    $('metric-name').replaceChildren(...matching.map(item=>new Option(item.metric,item.question)));
    updateMetricAction();
  }
  $('metric-period').addEventListener('change',renderMetricNames);
  $('metric-name').addEventListener('change',updateMetricAction);
  $('report-question').addEventListener('input',updateMetricAction);
  $('metric-use').onclick=()=>{
    if (busy || !source || !source.metricChoices?.some(item=>item.question===$('metric-name').value)) return;
    const question=$('metric-name').value;
    $('report-question').value=question;
    $('report-question').dispatchEvent(new Event('input',{bubbles:true}));
    $('report-form').requestSubmit();
  };
  $('metric-original').onclick=async()=>{
    const active=source;
    if (!active || busy) return;
    try {
      const {openSourcePage}=await import('./source-page-viewer.mjs');
      if (source===active) openSourcePage(active,1,[]);
    } catch { say('metric-status','原文预览暂时无法打开。可继续输入问题查证。'); }
  };

  $('metric-discover').onclick=async()=>{
    if (!source || busy) return;
    const panel=$('metric-panel'), trigger=$('metric-discover');
    const opening=panel.hidden;
    panel.hidden=!opening;
    trigger.setAttribute('aria-expanded',String(opening));
    if (!opening) return;
    const active=source;
    if (!active.metricChoices) {
      lock(true);
      queryTask=new AbortController();
      const signal=queryTask.signal;
      $('query-stop').disabled=false;
      $('query-progress').hidden=false;
      $('query-pages').hidden=true;
      say('metric-status','正在本机查找可核对的指标…');
      try {
        const pages=await readPages(active,signal);
        const {indexTaggedAnnual,listMetricChoices}=await import('./financial-metric-picker.mjs');
        active.taggedAnnual??=indexTaggedAnnual(pages);
        const company=forContext().company;
        const choices=await listMetricChoices(active,q=>lookupCell(active,pages,{question:q,company},signal),signal);
        signal.throwIfAborted();
        if (active!==source) return;
        active.metricChoices=choices;
      } catch(error) {
        if (signal.aborted) {
          panel.hidden=true;
          trigger.setAttribute('aria-expanded','false');
          say('metric-status','');
        } else {
          say('metric-status',error.message || '未能读取这份原表，可继续输入问题。');
          $('metric-original').hidden=false;
        }
        return;
      } finally {
        queryTask=null;
        $('query-progress').hidden=true;
        say('report-ask-status',signal.aborted?'已停止读取，可更换文件或重新选择指标。':'');
        lock(false);
        if (signal.aborted) trigger.focus();
      }
    }
    const periods=[...new Set(active.metricChoices.map(item=>item.period))];
    if (!periods.length) offerImagePages(active);
    $('metric-choices').hidden=!periods.length;
    $('metric-original').hidden=false;
    say('metric-status',periods.length?'':'未找到期间、单位和币种都能核对的指标。可直接提问或查看原文。');
    const previous=$('metric-period').value;
    $('metric-period').replaceChildren(...periods.map(p=>new Option(p,p)));
    if (periods.includes(previous)) $('metric-period').value=previous;
    renderMetricNames();
    if (periods.length) $('metric-period').focus({preventScroll:true});
  };

  async function lookupCell(active, pages, context, signal) {
    signal.throwIfAborted();
    const {indexTaggedAnnual,lookupTaggedAnnual}=await import('./financial-metric-picker.mjs');
    active.taggedAnnual??=indexTaggedAnnual(pages);
    const taggedTable = lookupTaggedAnnual(active.taggedAnnual,context);
    const nativeTable = active.annualTables?.length
      ? (await import('./financial-annual.mjs')).lookupAnnualPDF(active.annualTables, {...context,locateIncomeRow:true}) : null;
    const quarterTable = active.quarterTables?.length
      ? (await import('./financial-quarterly.mjs')).lookupQuarterPDF(active.quarterTables, active.quarterContext, context.question) : null;
    const cashTable = active.cashTables?.length
      ? (await import('./financial-cashflow.mjs')).lookupCashflow(active.cashTables, context.question) : null;
    const tables = [taggedTable,nativeTable,quarterTable,cashTable].filter(Boolean);
    return tables.length === 1 ? tables[0] : null;
  }

  async function askBrowser(active, context, signal) {
    const pages = await readPages(active, signal);
    if (active.imagePages?.length===pages.length) return {verification:'insufficient_evidence',localOnly:true,citations:[],
      answer:'整份 PDF 都没有可检索的正文，尚未核对图像中的数值。请在提问处选择原件页码。'};
    signal.throwIfAborted();
    const {comparisonRequest,comparePeriod} = await import('./financial-comparison.mjs');
    const comparison = comparisonRequest(context.question);
    const cell = comparison
      ? await comparePeriod(comparison,pages,question=>lookupCell(active,pages,{...context,question},signal))
      : await lookupCell(active,pages,context,signal);
    if (cell) return cell;
    const {question} = context;
    if (active.statementPages?.length) {
      const {lookupStatementPassage}=await import('./finance-statement-pages.mjs');
      const passage=lookupStatementPassage(active.statementPages,question,comparison);
      if (passage) return passage;
    }
    const {findDisclosurePassages} = await import('./financial-retrieval.mjs');
    const disclosure = findDisclosurePassages(pages, question);
    if (disclosure) return disclosure;
    const terms = tokens(question);
    const best = pages.flatMap((lines, page) => lines.map((line, index) => ({page, index, score:searchScore(question, line, terms)})))
      .filter(hit => hit.score > 0).sort((a, b) => b.score - a.score);
    const selected = [];
    for (const hit of best) {
      if (selected.some(entry => entry.page === hit.page && Math.abs(entry.index - hit.index) <= 2)) continue;
      selected.push(hit);
      if (selected.length === 3) break;
    }
    const citations = selected.map(({page, index}) => ({page:page + 1,
      quote:pages[page].slice(Math.max(0, index - 1), index + 2).join('\n').slice(0, 850)}));
    return {answer:citations.length ? noEvidence + ' 可以先核对这些相关原文。' : noEvidence + ' 请核对报告内容，或试试英文指标名。',
      verification:citations.length ? 'matching_excerpt' : 'insufficient_evidence', citations};
  }

  async function askService(active, {question, company}, published, signal) {
    const name = company || active.name;
    const uploadKey = JSON.stringify([name, published]);
    signal.throwIfAborted();
    const uploads = active.uploads ??= new Map();
    if (!uploads.has(uploadKey)) {
      const body = new FormData();
      body.append('company', name.slice(0, 100));
      body.append('file', active.file);
      if (published) body.append('published_on', published);
      // If the user stops while the server receives the file, retain the pending
      // receipt. A retry can use it without transferring the document again.
      const receipt = jsonRequest('reports', {method:'POST', body, signal:AbortSignal.timeout(120000)})
        .then(reply => {
          if (typeof reply.id !== 'string' || !reply.id) throw Error('服务未确认接收资料。');
          return reply.id;
        }).catch(error=>{ uploads.delete(uploadKey); throw error; });
      uploads.set(uploadKey,receipt);
    }
    say('report-ask-status', '本机未能直接查证，正在转交当前服务。已开始的资料传输可能继续完成。');
    let stopWaiting;
    const stopped = new Promise((_, reject) => {
      stopWaiting = () => reject(signal.reason);
      signal.addEventListener('abort',stopWaiting,{once:true});
    });
    let id;
    try { id = await Promise.race([uploads.get(uploadKey),stopped]); }
    finally { signal.removeEventListener('abort',stopWaiting); }
    signal.throwIfAborted();
    say('report-ask-status', '正在由当前服务查证原文…');
    return postJSON('reports/' + encodeURIComponent(id) + '/questions', {question, mode:'reader'},
      AbortSignal.any([signal,AbortSignal.timeout(45000)]));
  }

  async function queryReport(active, context, published, signal) {
    const local = await askBrowser(active,context,signal);
    if (active.imagePages?.length && ['matching_excerpt','insufficient_evidence'].includes(local.verification)) {
      offerImagePages(active);
      if (active.imagePages.length<active.pages.length)
        local.answer+=' 本次查找未覆盖没有正文文字层的页面，可打开原页核对。';
    } else $('scan-recovery').hidden=true;
    // A supplied disclosure date cannot precede an original period we actually identified.
    const end = local.fact?.periodEnd || local.calculation?.periodEnd || local.comparison?.current?.periodEnd;
    if (service && published && end && end > published) return {verification:'insufficient_evidence',citations:local.citations,
      answer:'所填披露日期 '+published+' 早于原表的报告期截止日 '+end+'。请核对资料日期后重新查找。'};
    if (!serviceAllowed() || active.file.size>byteLimit || active.publicURL || active.excerpt || local.localOnly ||
        ['source_table','computed_comparison','cashflow_calculation'].includes(local.verification)) return local;
    const {comparisonRequest} = await import('./financial-comparison.mjs');
    if (/同比/.test(context.question) || comparisonRequest(context.question)) return local;
    try {
      const result = await askService(active,context,published,signal);
      if (!result?.answer || !result.verification) throw Error('服务未返回完整答复。');
      if (['reviewed_evidence','source_earnings_cell','cited_draft'].includes(result.verification) &&
          !result.citations?.some(ref=>ref.quote?.trim() && (Number.isInteger(ref.page) && ref.page>0 || /^https:\/\//i.test(ref.url)))) {
        throw Error('服务答复缺少可核对的原文。');
      }
      if (local.citations.length && ['tool_timeout','insufficient_evidence'].includes(result.verification)) {
        return {...local,serviceNote:result.verification === 'tool_timeout'
          ? '服务查证超时。下方保留本机找到的相关原文。' : '当前服务也未定位到确定数值，下方保留本机找到的相关原文。'};
      }
      return result;
    } catch (error) {
      signal.throwIfAborted();
      const why = error.name === 'TimeoutError' ? '服务查证超时。' :
        (error.status >= 400 && error.status < 500 ? '服务提示：'+error.message+' ' : '当前服务未完成查证。');
      return {...local,serviceNote:why +
        (local.citations.length ? '下方保留本机找到的相关原文。' : '本机也未取得充分原文，可核对文件后重试。')};
    }
  }

  function evidenceLink(citation, active) {
    let target = null;
    if (citation.url) {
      try {
        const url = new URL(citation.url);
        if (url.protocol === 'https:' && !url.username && !url.password) target = url.href;
      } catch {}
    }
    const page = Number.isInteger(citation.page) && citation.page > 0 ? citation.page : null;
    if (!target && page && active.file.name.toLowerCase().endsWith('.pdf')) target = (active.publicURL || active.url) + '#page=' + page;
    const label = page ? '原文第 ' + page + ' 页' : (citation.source || '原始资料');
    if (!active.excerpt && page && (!target || target.startsWith('blob:') || (active.publicURL && target.startsWith(active.publicURL+'#page=')))) {
      const node = target ? el('a', label) : el('button', label, 'text-button');
      if (target) {
        node.href = target;
        node.target = '_blank';
        node.rel = 'noopener noreferrer';
      } else node.type = 'button';
      node.setAttribute('aria-haspopup', 'dialog');
      node.addEventListener('click', async event => {
        if (target && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
        event.preventDefault();
        try {
          const {openSourcePage} = await import('./source-page-viewer.mjs');
          if (source === active && node.isConnected) {
            const quotes = Array.from(node.closest('.citation').querySelectorAll('blockquote'), item => item.textContent);
            openSourcePage(active, page, quotes,{bindQuote:readerClip(active)});
          }
        } catch {
          say('report-copy-status', '原页预览暂时无法打开。可对照下方引文和手中的原文件。');
        }
      });
      return node;
    }
    if (!target) return el('strong', label);
    const link = el('a', label);
    link.href = target;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function makeNote(result, active, context) {
    const state = statusLabels[result.verification] || '待核对';
    const lines = ['财报查证摘录', '', '问题：' + context.question, '资料：' + active.name, '查证状态：' + state];
    if (context.company && context.company !== active.name) lines.push('公司或资料名称：' + context.company);
    if (result.fact) {
      lines.push('数值所属期间：' + result.fact.period, '单位：' + result.fact.unit + '（' + result.fact.currency + '）');
    } else if (!result.comparison && !result.calculation && context.period && !active.excerpt) {
      lines.push('用户填写的资料报告期：' + context.period);
    }
    lines.push('', result.answer);
    for (const citation of result.citations || []) {
      const link = evidenceLink(citation, active);
      lines.push('', active.originalUrl ? '截图核对文字' : link.textContent);
      if (citation.quote) lines.push(citation.quote);
      if (link.protocol === 'https:') lines.push(link.href);
    }
    if (!result.citations?.length) lines.push('', '本次未取得可引用的原文。');
    if (context.lead) lines.push('', '选题来源（新闻公告）', context.lead.source + ' · ' + context.lead.title, context.lead.url);
    if (active.identity) lines.push('', '原件 SHA-256：'+active.identity.sha256);
    return lines.join('\n');
  }

  function answerPresentation(result) {
    const comp = result.verification==='computed_comparison' && result.comparison;
    const cash = result.verification==='cashflow_calculation' && result.calculation;
    if (!comp && !cash) return el('p',result.answer,'answer-text');
    const body=el('div',null,'derived-answer');
    body.append(el('p',result.answer.split('\n')[0],'answer-text'));
    const data=comp || cash;
    const table=el('table');
    table.append(el('caption','原表金额 · '+data.unit+'（'+data.currency+'）'));
    const rows=comp ? [
      ['基期 · '+comp.base.period,comp.base.value],
      ['本期 · '+comp.current.period,comp.current.value],
      ['差额（本期减基期）',comp.delta],
    ] : [['经营活动现金净额',cash.operating],['购买固定资产的现金流（原表符号）',cash.purchases]];
    for (const [label,value] of rows) {
      const row=table.insertRow(), name=el('th',label);
      name.scope='row';row.append(name);
      row.append(el('td',value,String(value).length>18 ? 'long-value' : ''));
    }
    body.append(table);
    if (comp?.reason) body.append(el('p',comp.reason,'computation-note'));
    const details=el('details',null,'calculation-detail');
    details.append(el('summary','查看计算公式'),el('p',data.formula));
    body.append(details);
    return body;
  }

  async function offerComparison(result,active,context,shown) {
    const fact=result.fact;
    if (result.verification!=='source_table' || !fact?.metric || !active.pages) return;
    let year, quarter='';
    if (fact.months===3) {
      const fiscal=active.quarterContext?.fiscal;
      if (!fiscal || fiscal.end!==fact.periodEnd) return;
      year=Number(fiscal.year);
      quarter=String(fiscal.quarter);
    } else {
      if (fact.months && fact.months!==12) return;
      year=Number(/^(20\d\d) (?:年度|财年)/.exec(fact.period)?.[1] || fact.periodEnd?.slice(0,4));
      if (!year) return;
    }
    const {comparePeriod}=await import('./financial-comparison.mjs');
    if (lastAnswer!==shown) return;
    const signal=new AbortController().signal;
    const comparison=await comparePeriod({year,quarter,metric:fact.metric},active.pages,
      question=>lookupCell(active,active.pages,{...context,question},signal));
    const c=comparison?.comparison;
    if (lastAnswer!==shown || !c || c.current.value!==fact.value || c.unit!==fact.unit || c.currency!==fact.currency ||
        (fact.periodEnd && c.current.periodEnd!==fact.periodEnd) ||
        (active.excerpt?.page || comparison.citations[0]?.page)!==result.citations?.[0]?.page) return;
    const button=$('report-compare');
    button.textContent='与 '+(year-1)+(quarter?' 财年 Q'+quarter:' 财年')+' 比较';
    button.hidden=false;
    button.onclick=()=>{
      if (busy || lastAnswer!==shown || source!==active) return;
      $('report-question').value=year+(quarter?' Q'+quarter:' 年')+fact.metric+'同比变动多少？';
      $('report-question').dispatchEvent(new Event('input',{bubbles:true}));
      $('report-form').requestSubmit();
    };
  }

  function showResult(result, active, context) {
    if (!result.answer || typeof result.answer !== 'string') throw Error('没有收到可显示的答复。');
    lastAnswer = {result,active,context};
    if (result.verification === 'insufficient_evidence' &&
        result.trace?.some(step => step.tool === 'check_cell_consistency' && step.result === 'conflicting_amounts')) {
      result = {...result, answer: '报告里有多处金额，当前问题无法确定该用哪一个。可写明所查口径，并加上“请引用原表的精确金额”后再查。'};
    }
    if (active.excerpt && result.citations) {
      result = {...result, citations:result.citations.map(citation => ({...citation, ...active.excerpt}))};
    }
    displayedResult = makeNote(result, active, context);
    const canKeep = ['source_table', 'source_earnings_cell', 'reviewed_evidence', 'computed_comparison','cashflow_calculation'].includes(result.verification)
      && result.citations?.some(citation => typeof citation.quote === 'string' && citation.quote.trim());
    const canClip = ['matching_excerpt','cited_draft'].includes(result.verification)
      && result.citations?.some(c=>c.quote?.trim());
    $('report-find-source').hidden=Boolean(active.excerpt || !['matching_excerpt','insufficient_evidence','cited_draft'].includes(result.verification));
    window.FinanceNotebook?.setCurrent(canKeep
      ? {question:context.question, source:active.name, note:displayedResult, answer:result.answer,original:active.identity,
        lead:context.lead && {title:context.lead.title,url:context.lead.url},
        status:statusLabels[result.verification], comparison:result.comparison, calculation:result.calculation, fact:result.fact && {
          period:result.fact.period, unit:result.fact.unit, currency:result.fact.currency,
          value:result.fact.value, metric:result.fact.metric,
        }, citations:result.citations.filter(c => c.quote?.trim()).map(c => {
          const link = evidenceLink(c,active);
          return {page:c.page, quote:c.quote, url:link.protocol === 'https:' ? link.href : ''};
        })}
      : null, true, canClip);
    $('report-answer-card').dataset.verification = result.verification || '';
    $('report-answer-card').hidden = false;
    $('report-answer').hidden = false;
    $('report-copy').hidden = false;
    $('report-answer').replaceChildren(el('p', context.question, 'asked'), el('span', statusLabels[result.verification] || '待核对', 'answer-state'),
      answerPresentation(result));
    const citations = result.citations || [];
    say('report-evidence-title', active.excerpt ? '合并利润表 · 年度栏摘录' : '原文引用');
    const pages = new Map();
    for (const citation of citations) {
      const heading = el('div', null, 'citation-heading');
      if (active.originalUrl) {
        heading.append(el('strong', '截图核对文字'), ' ');
        const original = el('a', '打开原图');
        original.href = active.originalUrl;
        original.target = '_blank';
        original.rel = 'noopener noreferrer';
        heading.append(original);
      } else heading.append(evidenceLink(citation, active));
      const key = JSON.stringify([heading.textContent, heading.querySelector('a')?.href]);
      if (!pages.has(key)) {
        const item = el('div', null, 'citation');
        item.append(heading);
        pages.set(key, item);
        $('report-citations').append(item);
      }
      const item = pages.get(key);
      if (citation.quote) {
        item.append(el('blockquote', citation.quote));
        if (canClip && window.FinanceNotebook) {
          const clip = el('button','摘录到待核对','text-button');
          clip.type = 'button';
          bindPassage(clip,active,context,citation);
          item.append(clip);
        }
      }
    }
    $('report-evidence').hidden = !citations.length;
    offerComparison(result,active,context,lastAnswer).catch(()=>{ /* The original cell remains actionable. */ });
  }

  function bindPassage(button,active,context,citation,feedback) {
    const link=evidenceLink(citation,active);
    const provenance=citation.method==='ocr'?'本页图像经本机 OCR 识别并由使用者选取，转录与金额待核对。':
      citation.method==='manual'?'本页图像由使用者手工转录，文字与金额待核对。':'此段原文由使用者选取，金额及结论待核对。';
    const note=makeNote({verification:'manual_passage',answer:provenance,citations:[citation]},active,context);
    return window.FinanceNotebook.bindPassage(button,{
      kind:'passage',question:context.question,source:active.name,note,status:statusLabels.manual_passage,
      answer:'',original:active.identity,lead:context.lead && {title:context.lead.title,url:context.lead.url},
      citations:[{page:citation.page,quote:citation.quote,url:link.protocol==='https:'?link.href:''}],
    },feedback);
  }
  function readerClip(active) {
    if (!window.FinanceNotebook) return;
    return (button,citation,keyword,feedback)=>{
      const context={...forContext(),lead};
      if (keyword) context.question='全文查找“'+keyword+'”';
      else if (!context.question) context.question='摘录图像第 '+citation.page+' 页';
      return bindPassage(button,active,context,citation,feedback);
    };
  }

  $('report-form').onsubmit = async event => {
    event.preventDefault();
    if (!source) {
      say('report-ask-status', leadFiling ? '可选择自己的财报，也可用下方公开年报开始查证。' : '问题已保留，请添加要查询的财报或截图。');
      $(leadFiling?'public-filing-read':'report-file').focus();
      return;
    }
    if (busy) return;
    const context = {...forContext(),lead};
    if (!context.question) { say('report-ask-status', '请填写财报问题。'); return; }
    const active = source;
    const published = $('report-published').value;
    let recoveryFocus;
    clearResult();
    lock(true);
    queryTask = new AbortController();
    const signal = queryTask.signal;
    $('query-progress').hidden = false;
    $('query-stop').disabled = false;
    $('query-pages').hidden = true;
    say('report-ask-status', '正在查证…');
    try {
      const result = await queryReport(active,context,published,signal);
      signal.throwIfAborted();
      await identifySource(active);
      signal.throwIfAborted();
      const current = forContext();
      if (source !== active || current.question !== context.question || current.company !== context.company ||
          current.period !== context.period || $('report-published').value !== published) {
        say('report-ask-status', '问题或资料信息已更改，请重新查找。');
        return;
      }
      showResult(result, active, context);
      forgetQuestion(Boolean(lead || active.originalUrl || privatePrompt));
      say('report-ask-status', result.serviceNote || '');
      $('answer-title').focus({preventScroll:true});
      $('answer-title').scrollIntoView({block:'start'});
    } catch (error) {
      const fileMessage = error.name==='PasswordException' ? '这份 PDF 需要密码。请使用可读取的副本或添加相关页截图。' :
        error.name==='InvalidPDFException' ? '未能读取 PDF 文件结构。请重新下载原件，或添加相关页截图。' : '';
      if (!signal.aborted) recoveryFocus=fileMessage?'report-file':'report-ask';
      say('report-ask-status', signal.aborted ? '已停止等待本次结果，可修改问题或重新查找。' : fileMessage || error.message || '查证遇到问题，请重试。');
    } finally {
      queryTask = null;
      $('query-progress').hidden = true;
      lock(false);
      if (signal.aborted || recoveryFocus) $(recoveryFocus || 'report-ask').focus();
    }
  };

  $('report-copy').onclick = async () => {
    if (!displayedResult) return;
    try {
      await navigator.clipboard.writeText(displayedResult);
      say('report-copy-status', '已复制答案和出处。');
    } catch { say('report-copy-status', '剪贴板不可用，仍可下载查证摘录。'); }
  };

  $('report-download').onclick = () => {
    if (!displayedResult) return;
    const blob = new Blob(['\uFEFF', displayedResult], {type:'text/plain;charset=utf-8'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = '财报查证摘录.txt';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    say('report-copy-status', '已生成 TXT 摘录。');
  };
  resumeQuestion();
})();
