'use strict';

(() => {
  const {byId: $, el, service, searchScore, tokens} = Studio;
  const noEvidence = '没有定位到可直接回答这道问题的原表数值。';
  const byteLimit = 15 * 1024 * 1024;
  const metrics = [
    ['营业收入', /^(?:营业(?:总)?收入|营收|(?:total |net )?revenues?)$/i],
    ['净利润', /^(?:净利润|净收益|net income)$/i],
    ['营业成本', /^(?:营业成本|cost of revenue)$/i],
    ['经营现金流', /^(?:经营现金流|经营活动产生的现金流量净额|cash from operations)$/i],
  ];
  const statusLabels = {
    source_earnings_cell: '已定位原表数值',
    reviewed_evidence: '已找到资料依据',
    not_yet_disclosed: '所问期间尚未结束',
    insufficient_evidence: '现有资料证据不足',
    cited_draft: '有原文引用，待核对',
    tool_timeout: '查证超时',
    source_table: '已定位原表数值',
    matching_excerpt: '相关原文',
  };
  const say = (id, value) => { $(id).textContent = value; };
  let source = null;
  let ocr = null;
  let suggestion = null;
  let displayedResult = null;
  let busy = false;
  const exampleQuestion = 'Alphabet 2024 年合并营业收入是多少？';
  function updateExample() {
    $('report-example').hidden = Boolean(source || ocr || $('report-question').value.trim());
  }
  say('report-runtime', service ? '本机版' : '浏览器版');
  say('report-capability', service
    ? '截图在浏览器识别。查找时，资料由本机服务读取。'
    : '资料在浏览器内处理。可查格式明确的财务表格或搜索原文。');
  $('report-published-field').hidden = !service;
  if (!service) {
    const instructions = el('a', '本机运行说明');
    instructions.href = 'https://github.com/shuboyu0520/report-evidence-workbench#run-reader';
    $('report-capability').append(' ', instructions);
  }

  function startDailyBrief() {
    const sources = $('daily-sources');
    const retry = $('daily-retry');
    const editionDay = new Intl.DateTimeFormat('sv-SE', {
      timeZone:'Australia/Sydney', year:'numeric', month:'2-digit', day:'2-digit',
    });
    let displayedDate = '';
    let attemptedDate = '';
    let nextAttempt = 0;
    let loading = false;

    async function readEdition(url, timeout) {
      const response = await fetch(url, {
        cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(timeout),
      });
      if (!response.ok) throw Error('daily feed unavailable');
      return response.json();
    }

    async function publicEdition(today) {
      const key = 'finance-public-edition-v1';
      const acceptable = data => data && ['fresh','stale'].includes(data.status) &&
        /^\d{4}-\d\d-\d\d$/.test(data.date) && data.date <= today &&
        Array.isArray(data.items) && data.items.length > 0 && data.items.length <= 3 &&
        data.items.every(item => typeof item?.question === 'string' && item.question.trim() &&
          typeof item.title === 'string' && item.title.trim() && item.source &&
          /^https:\/\/(?:www\.hkma\.gov\.hk\/gb_chi\/news-and-media\/press-releases\/|www\.federalreserve\.gov\/newsevents\/pressreleases\/)/.test(item.url) &&
          Number.isFinite(Date.parse(item.published_at)));
      let best;
      try {
        const cached = JSON.parse(localStorage.getItem(key));
        if (acceptable(cached)) best = cached;
      } catch { /* Private browsing can disable storage. */ }
      const bundled = new URL('studio/finance-daily.json', document.baseURI);
      const live = 'https://raw.githubusercontent.com/shuboyu0520/report-evidence-workbench/finance-daily/edition.json';
      for (const url of [bundled, live]) {
        if (best?.date === today) break;
        try {
          const data = await readEdition(url, 6500);
          if (acceptable(data) && (!best || data.date >= best.date)) best = data;
        } catch { /* Keep the newest available dated edition. */ }
      }
      if (!best) throw Error('no public edition available');
      try { localStorage.setItem(key, JSON.stringify(best)); } catch { /* Storage is optional. */ }
      return best;
    }

    function fillQuestion(question) {
      const input = $('report-question');
      if (busy) return;
      if (input.value.trim() && input.value.trim() !== question &&
          !window.confirm('用推荐问题替换提问框里现有的内容？')) return;
      input.value = question;
      input.dispatchEvent(new Event('input', {bubbles:true}));
      clearResult();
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
      const choose = el('button', question, 'daily-question');
      choose.type = 'button';
      choose.onclick = () => fillQuestion(question);
      choose.append(el('span', '填入 ↖', 'daily-use'));
      const article = el('a', item.title);
      article.title = item.title;
      article.href = url.href;
      article.target = '_blank';
      article.rel = 'noopener noreferrer';
      const meta = el('div', null, 'daily-origin');
      const attribution = el('span', item.source + ' · ');
      const timestamp = el('time', editionDay.format(published));
      timestamp.dateTime = published.toISOString();
      timestamp.title = '发布日期（悉尼时间）';
      attribution.append(timestamp);
      meta.append(attribution, article);
      const row = el('li');
      row.append(choose, meta);
      return row;
    }

    async function refresh(force = false) {
      const today = editionDay.format(new Date());
      if (document.hidden || loading || (!force && attemptedDate === today && Date.now() < nextAttempt)) return;
      attemptedDate = today;
      loading = true;
      retry.disabled = true;
      if (displayedDate && displayedDate !== today) say('daily-status', '正在获取新一期，以下为上期选题。');
      try {
        const data = service ? await readEdition('/api/finance/daily', 65000) : await publicEdition(today);
        if (!['fresh','stale'].includes(data.status) || !/^\d{4}-\d\d-\d\d$/.test(data.date) || !Array.isArray(data.items)) {
          throw Error('invalid daily edition');
        }
        const rows = data.items.map(questionRow).filter(Boolean);
        if (!rows.length) throw Error('empty daily edition');
        displayedDate = data.date;
        const stale = data.status === 'stale' || data.date !== editionDay.format(new Date());
        const generated = ['external','ollama'].includes(data.engine) ? ' · AI 拟题' : ' · 按新闻主题推荐';
        say('daily-edition', data.date + ' 悉尼版' + generated);
        say('daily-status', stale ? '最新一期暂未取得，以下为最近可用的选题。' : '');
        $('daily-list').replaceChildren(...rows);
        $('daily-controls').hidden = false;
        sources.hidden = !stale;
        retry.hidden = !stale;
        nextAttempt = stale ? Date.now() + 5 * 60000 : Infinity;
      } catch {
        say('daily-status', displayedDate
          ? '更新暂时不可用，以下为上次载入的选题。'
          : '每日选题暂时不可用，可以先查看官方新闻稿。');
        sources.hidden = false;
        retry.hidden = false;
        nextAttempt = Date.now() + 5 * 60000;
      } finally {
        loading = false;
        retry.disabled = false;
      }
    }
    retry.onclick = () => refresh(true);
    document.addEventListener('visibilitychange', () => refresh());
    window.addEventListener('pageshow', () => refresh());
    window.addEventListener('online', () => refresh(true));
    window.setInterval(() => refresh(), 60_000);
    refresh();
  }
  startDailyBrief();

  function lock(value) {
    busy = value;
    for (const id of ['report-file', 'report-photo', 'question-photo',
      'report-remove', 'report-ask', 'report-example', 'report-clarify', 'report-apply', 'report-ocr-use', 'daily-controls']) {
      $(id).disabled = value;
    }
    $('report-form').setAttribute('aria-busy', String(value));
  }

  function clearSuggestion() {
    suggestion = null;
    $('report-suggestion').hidden = true;
    say('report-clarify-status', '');
    updateExample();
  }

  function clearResult() {
    displayedResult = null;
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
    if (source.excerpt && $('report-question').value.trim() === exampleQuestion) $('report-question').value = '';
    URL.revokeObjectURL(source.url);
    if (source.originalUrl) URL.revokeObjectURL(source.originalUrl);
    source = null;
    $('report-source-image').removeAttribute('href');
    $('report-source-image').hidden = true;
  }

  function selectSource(file, {name = file.name, company = '', period = '', originalImage = null, excerpt = null} = {}) {
    releaseSource();
    source = {file, name, excerpt, url: URL.createObjectURL(file),
      originalUrl: originalImage ? URL.createObjectURL(originalImage) : null, uploadedId: '', uploadKey: '', pages: null};
    $('report-source').hidden = false;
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
    $('report-company').value = (company || name.replace(/\.[^.]+$/, '')).slice(0, 100);
    $('report-period').value = period;
    $('report-published').value = '';
    say('report-source-status', '');
    clearSuggestion();
    clearResult();
    clearOCR();
  }

  $('report-example').onclick = async () => {
    if (busy || source || ocr || $('report-question').value.trim()) return;
    lock(true);
    say('report-ask-status', '正在打开 Alphabet 业绩公告摘录…');
    try {
      const response = await fetch(new URL('studio/alphabet-2024-income.txt', document.baseURI));
      if (!response.ok) throw Error();
      const text = await response.text();
      const original = /^原始公告：(https:\/\/[^\s]+#page=(\d+))\s*$/m.exec(text);
      if (!original) throw Error();
      if ($('report-question').value.trim()) { say('report-ask-status', ''); return; }
      const file = new File([text], 'alphabet-2024-income.txt', {type:'text/plain;charset=utf-8'});
      selectSource(file, {name:'Alphabet · 合并利润表', company:'Alphabet', period:'2024 财年',
        excerpt:{url:original[1], page:Number(original[2])}});
      $('report-question').value = exampleQuestion;
    } catch {
      say('report-ask-status', '公告摘录暂时无法读取，请重试或添加自己的财报。');
      return;
    } finally { lock(false); }
    $('report-form').requestSubmit();
  };

  $('report-remove').onclick = () => {
    releaseSource();
    $('report-source').hidden = true;
    $('report-source-fields').hidden = true;
    say('report-file-label', '添加财报');
    $('report-file').value = '';
    clearSuggestion();
    clearResult();
    clearOCR();
    say('report-source-status', '');
    $('report-file').focus();
  };

  function chooseReport(file) {
    if (!/\.(?:pdf|txt)$/i.test(file.name) || !file.size || file.size > byteLimit) {
      say('report-source-status', '请选择 15 MiB 以内的 PDF 或 UTF-8 TXT。');
      return;
    }
    selectSource(file);
    $('report-question').focus();
  }

  async function takePhoto(file, target) {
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
      const text = await SplitReceipts.recognize(file, percent => {
        if (percent !== null) say(status, '正在识别图片 ' + percent + '%…');
      });
      if (!text) throw Error('图片里没有读到文字。请试试光线充足、文字清晰的图片。');
      ocr = {target, file, url:URL.createObjectURL(file)};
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
      clearOCR();
      clearSuggestion();
      $('report-question').focus();
    } else {
      const name = ocr.file.name;
      selectSource(new File([text], name.replace(/\.[^.]+$/, '') + '.txt', {type:'text/plain;charset=utf-8'}), {name, originalImage:ocr.file});
      $('report-question').focus();
    }
  };

  for (const id of ['report-question', 'report-company', 'report-period']) {
    $(id).addEventListener('input', clearSuggestion);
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
    if (company && !question.includes(company)) updated = company + '：' + updated;
    else if (!company) missing.push('公司或资料名称');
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
    if (!res.ok) throw Error(typeof data.detail === 'string' ? data.detail : '请求未完成（' + res.status + '）。');
    return data;
  }

  function postJSON(path, body) {
    return jsonRequest(path, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
  }

  $('report-clarify').onclick = async () => {
    const context = forContext();
    clearSuggestion();
    if (!context.question) { say('report-clarify-status', '先写下想了解的财报问题。'); $('report-question').focus(); return; }
    lock(true);
    say('report-clarify-status', '正在整理你的问题…');
    try {
      let result = suggestLocally(context);
      if (service) {
        try { result = await postJSON('reports/clarify', context); }
        catch { say('report-clarify-status', '使用本机规则补全问题。'); }
      }
      if (forContext().question !== context.question || forContext().company !== context.company || forContext().period !== context.period) return;
      if (!result.question || typeof result.question !== 'string') result = suggestLocally(context);
      suggestion = result.question;
      say('report-suggestion-title', result.engine === 'ollama' ? 'AI 助手建议' : '问题整理建议');
      say('report-missing', result.missing?.length ? '建议确认：' + result.missing.join('、') : '核对建议后，可以继续编辑。');
      say('report-suggested-question', suggestion);
      $('report-suggestion').hidden = false;
      say('report-clarify-status', '');
    } finally { lock(false); }
  };

  $('report-apply').onclick = () => {
    if (!suggestion) return;
    $('report-question').value = suggestion;
    clearSuggestion();
    $('report-question').focus();
  };

  async function readPages(active) {
    if (active.pages) return active.pages;
    const buffer = await active.file.arrayBuffer();
    if (active.file.name.toLowerCase().endsWith('.txt')) {
      let text;
      try { text = new TextDecoder('utf-8', {fatal:true}).decode(buffer); }
      catch { throw Error('请将 TXT 保存为 UTF-8 后重试。'); }
      const pages = text.split('\f').map(page => page.split(/\r?\n/).map(line => line.trim()).filter(Boolean));
      if (text.length > 3_000_000 || pages.length > 500) throw Error('文档过长，请仅导入需要的章节。');
      active.pages = pages;
    } else {
      const pdfjs = await import('./vendor/pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('studio/vendor/pdf.worker.min.mjs', document.baseURI).href;
      const task = pdfjs.getDocument({data:new Uint8Array(buffer), isEvalSupported:false, useSystemFonts:true});
      try {
        const pdf = await task.promise;
        if (pdf.numPages > 500) throw Error('最多支持 500 页。');
        const pages = [];
        let count = 0;
        for (let index = 1; index <= pdf.numPages; index++) {
          const page = await pdf.getPage(index);
          const result = await page.getTextContent();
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
        active.pages = pages;
      } finally { await task.destroy().catch(() => {}); }
    }
    if (!active.pages.some(page => page.some(line => line.trim()))) {
      active.pages = null;
      throw Error('没有读到文字。扫描版 PDF 可截取相关页，再上传截图识别。');
    }
    return active.pages;
  }

  // The browser answers only exact annual-table lookups with one matching value and a stated unit.
  function annualLookup(pages, {question, company}) {
    const years = [...new Set(question.match(/\b20\d{2}\b/g) || [])];
    if (years.length !== 1) return null;
    let metricPhrase = question;
    if (company) metricPhrase = metricPhrase.replaceAll(company, '');
    metricPhrase = metricPhrase.replace(/[。？！？，、:：?]/g, ' ').trim()
      .replace(/请给出(?:报告期|币种|单位|原文出处|原文依据|原表|和|\s)+$/u, '')
      .replace(/^(?:请问|请查一下|查一下|获取|查询)\s*/u, '')
      .replace(/\s*20\d{2}\s*(?:年年度|年度|年)?\s*/u, ' ')
      .replace(/(?:集团|合并)/g, ' ')
      .replace(/(?:是?多少|是多少|的金额)\s*$/u, '').trim();
    const requested = metrics.filter(([, exact]) => exact.test(metricPhrase));
    if (requested.length !== 1) return null;
    const [label, exact] = requested[0];
    const consolidated = /合并|集团/.test(question);
    const matches = [];
    for (const [page, lines] of pages.entries()) {
      const unit = lines.map(line => /^单位[：:]\s*(.{1,30})$/.exec(line)).find(Boolean)?.[1];
      const currency = lines.map(line => /^币种[：:]\s*(CNY|AUD|USD|HKD|TWD|EUR)$/i.exec(line)).find(Boolean)?.[1];
      const scopes = lines.filter(line => /^口径[：:]/.test(line));
      const annual = lines.some(line => /^期间[：:]\s*年度$/.test(line));
      if (!unit || !currency || (consolidated && (scopes.length !== 1 || !/^口径[：:]\s*合并$/.test(scopes[0])))) continue;
      let header = null;
      for (const [index, line] of lines.entries()) {
        if (!line.includes('|')) { header = null; continue; }
        let cells = line.split('|').map(cell => cell.trim());
        if (!cells[0]) cells = cells.slice(1);
        if (!cells.at(-1)) cells = cells.slice(0, -1);
        if (/^(项目|指标|科目|metric|item)$/i.test(cells[0])) {
          const rest = cells.slice(1);
          const validYears = rest.every(value => (annual ? /^20\d{2}(?:\s*年(?:度)?)?$/ : /^20\d{2}\s*年度$/).test(value));
          header = rest.length > 0 && validYears ? {cells, index} : null;
          continue;
        }
        if (!header || cells.length !== header.cells.length || !exact.test(cells[0])) continue;
        const columns = header.cells.flatMap((value, i) => value.startsWith(years[0]) ? [i] : []);
        if (columns.length !== 1) continue;
        const raw = cells[columns[0]];
        if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) continue;
        const quote = [...lines.filter(row => /^(口径|期间|单位|币种)[：:]/.test(row)), lines[header.index], line].join('\n');
        matches.push({answer:years[0] + ' 年' + label + '为 ' + raw + ' ' + unit + '（' + currency.toUpperCase() + '）。',
          citations:[{page:page + 1, quote}], verification:'source_table'});
      }
    }
    return matches.length === 1 ? matches[0] : null;
  }

  async function askBrowser(active, context) {
    const pages = await readPages(active);
    const exact = annualLookup(pages, context);
    if (exact) return exact;
    const {question} = context;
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

  async function askService(active, {question, company}, published) {
    const name = company || active.name;
    const uploadKey = JSON.stringify([name, published]);
    if (!active.uploadedId || active.uploadKey !== uploadKey) {
      const body = new FormData();
      body.append('company', name.slice(0, 100));
      body.append('file', active.file);
      if (published) body.append('published_on', published);
      say('report-ask-status', '正在读取报告…');
      const uploaded = await jsonRequest('reports', {method:'POST', body});
      active.uploadedId = uploaded.id;
      active.uploadKey = uploadKey;
    }
    say('report-ask-status', '正在查证指标和原文…');
    return postJSON('reports/' + encodeURIComponent(active.uploadedId) + '/questions', {question, mode:'reader'});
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
    if (!target && page && active.file.name.toLowerCase().endsWith('.pdf')) target = active.url + '#page=' + page;
    const label = page ? '原文第 ' + page + ' 页' : (citation.source || '原始资料');
    if (!target) return el('strong', label);
    const link = el('a', label);
    link.href = target;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function showResult(result, active, question) {
    if (!result.answer || typeof result.answer !== 'string') throw Error('没有收到可显示的答复。');
    if (result.verification === 'insufficient_evidence' &&
        result.trace?.some(step => step.tool === 'check_cell_consistency' && step.result === 'conflicting_amounts')) {
      result = {...result, answer: '报告里有多处金额，当前问题无法确定该用哪一个。可写明所查口径，并加上“请引用原表的精确金额”后再查。'};
    }
    if (active.excerpt && result.citations) {
      result = {...result, citations:result.citations.map(citation => ({...citation, ...active.excerpt}))};
    }
    displayedResult = result;
    $('report-answer-card').hidden = false;
    $('report-answer').hidden = false;
    $('report-copy').hidden = false;
    $('report-answer').replaceChildren(el('p', question, 'asked'), el('span', statusLabels[result.verification] || '财报查证结果', 'answer-state'),
      el('p', result.answer, 'answer-text'));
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
      if (citation.quote) item.append(el('blockquote', citation.quote));
    }
    $('report-evidence').hidden = !citations.length;
  }

  $('report-form').onsubmit = async event => {
    event.preventDefault();
    if (!source) {
      say('report-ask-status', '问题已保留，请添加要查询的财报或截图。');
      $('report-file').focus();
      return;
    }
    if (busy) return;
    const context = forContext();
    if (!context.question) { say('report-ask-status', '请填写财报问题。'); return; }
    const active = source;
    const published = $('report-published').value;
    clearResult();
    lock(true);
    say('report-ask-status', '正在查证…');
    try {
      const result = service && !active.excerpt
        ? await askService(active, context, published)
        : await askBrowser(active, context);
      showResult(result, active, context.question);
      say('report-ask-status', '');
      $('answer-title').focus({preventScroll:true});
      $('report-answer-card').scrollIntoView({block:'nearest'});
    } catch (error) {
      say('report-ask-status', error.name === 'PasswordException'
        ? '请上传可直接读取的 PDF。' : (error.message || '查证遇到问题，请重试。'));
    } finally { lock(false); }
  };

  $('report-copy').onclick = async () => {
    if (!displayedResult) return;
    const lines = [displayedResult.answer, ...(displayedResult.citations || []).map(item =>
      ['第 ' + (item.page || '—') + ' 页', item.quote, item.url].filter(Boolean).join('\n'))];
    try {
      await navigator.clipboard.writeText(lines.join('\n\n'));
      say('report-copy-status', '已复制答案和出处。');
    } catch { say('report-copy-status', '剪贴板不可用，可以选中文字复制。'); }
  };
})();
