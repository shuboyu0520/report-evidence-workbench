'use strict';
// Only the public application shell is cached. Original user files and API responses are excluded.
const prefix='agent-studio:'+self.registration.scope+':';
const cacheName=prefix+'2026-12-04.reader.7';
// The model and language packs are byte-identical across these app releases.
const modelCacheName = prefix + 'models-eb9edf2d2f9a';
const compatibleShells = [prefix + '2026-12-04.handovers1', prefix + '2026-12-04.visual2'];
const editionUrl = new URL('studio/finance-daily.json', self.registration.scope).href;
// The standalone builder reads this JSON inventory and emits only its product's groups.
const productInventory = {
  "shared": {
    "shell": [
      "studio/common.js",
      "studio/ui.css",
      "studio/document-ocr.js"
    ],
    "lazy": [
      "studio/vendor/ocr/tesseract.min.js",
      "studio/vendor/ocr/worker.min.js",
      "studio/vendor/ocr/tesseract-core-lstm.wasm.js",
      "studio/vendor/ocr/chi_sim.traineddata.gz",
      "studio/vendor/ocr/eng.traineddata.gz"
    ],
    "notices": [
      "studio/vendor/ocr/TESSDATA-LICENSE.txt",
      "studio/vendor/ocr/TESSERACT-CORE-LICENSE.txt",
      "studio/vendor/ocr/TESSERACT-JS-LICENSE.md",
      "studio/vendor/ocr/worker.min.js.LICENSE.txt",
      "studio/vendor/ocr/tesseract.min.js.LICENSE.txt",
      "studio/vendor/ocr/OCR-ThirdPartyNotices.txt"
    ]
  },
  "finance": {
    "entry": "evidence-review.html",
    "manifest": "studio/reports.webmanifest",
    "shell": [
      "studio/financial-workbench.js",
      "studio/financial-workbench.css",
      "studio/source-page-viewer.mjs",
      "studio/financial-scan-page.mjs",
      "studio/source-page-viewer.css",
      "studio/finance-notebook.js",
      "studio/finance-original.mjs",
      "studio/finance-public-report.mjs",
      "studio/finance-print.mjs",
      "studio/pdf-runtime.mjs",
      "studio/finance-notebook-csv.mjs",
      "studio/finance-notebook-backup.mjs",
      "studio/financial-annual.mjs",
      "studio/finance-statement-pages.mjs",
      "studio/financial-metric-picker.mjs",
      "studio/financial-quarterly.mjs",
      "studio/financial-comparison.mjs",
      "studio/financial-cashflow.mjs",
      "studio/financial-retrieval.mjs",
      "studio/alphabet-2024-income.txt",
      "studio/tencent-2024-income.txt",
      "studio/xiaomi-2024-income.txt",
      "studio/finance-daily.json",
      "studio/reports.webmanifest",
      "studio/reports-180.png",
      "studio/reports-192.png",
      "studio/reports-512.png"
    ],
    "runtime": {
      "studio/vendor/pdf.min.mjs": "2221020ea508479dcc1221f36f2731656339230097c69ba1f78802832c0ad685",
      "studio/vendor/pdf.worker.min.mjs": "51a2fd1ea47f1a9b0814e65e0c336c739c54957795ee774e8f93cb81e8028dd1"
    },
    "notices": [
      "studio/vendor/PDFJS-LICENSE.txt"
    ]
  },
  "split": {
    "entry": "splitagent.html",
    "manifest": "studio/split.webmanifest",
    "shell": [
      "studio/split.webmanifest",
      "studio/split-180.png",
      "studio/split-192.png",
      "studio/split-512.png",
      "studio/itemized-receipt-example.png",
      "studio/split-ledger.css",
      "studio/split-ledger-finish.css",
      "studio/split-tools.js",
      "studio/split-personal-statement.js",
      "studio/split-repayments.js",
      "studio/split-statement-images.js",
      "studio/split-activities.js",
      "studio/split-backup.js",
      "studio/split-store.js",
      "studio/split-receipts.js",
      "studio/split-assistant.js",
      "studio/split.js",
      "studio/split-language.mjs",
      "studio/split-language-worker.mjs",
      "studio/split-language-index.json"
    ],
    "lazy": [
      "studio/vendor/bge/ort.wasm.min.mjs",
      "studio/vendor/bge/ort-wasm-simd-threaded.mjs",
      "studio/vendor/bge/ort-wasm-simd-threaded.wasm",
      "studio/vendor/bge/bge-small-zh-int8.onnx",
      "studio/vendor/bge/vocab.txt"
    ],
    "notices": [
      "studio/vendor/bge/BGE-LICENSE.txt",
      "studio/vendor/bge/ORT-LICENSE.txt",
      "studio/vendor/bge/ORT-ThirdPartyNotices.txt"
    ]
  },
  "archive": {
    "shell": [
      "archive-review.html",
      "evidence-review.js",
      "evidence-review-data.js",
      "evidence-review.css",
      "studio/company-reports.js",
      "studio/company-reader-runs.js",
      "studio/tech-validation.js",
      "splitagent-evaluation.json",
      "studio/documents.js"
    ]
  }
};
const groups=Object.values(productInventory);
const paths=['index.html',...groups.flatMap(group=>[...(group.entry?[group.entry]:[]),...(group.shell||[])])];
const urls=new Set(paths.map(path=>new URL(path,self.registration.scope).href));
const pagesWithAdditionalAssets = {
  'index.html':['studio/studio-theme.css'],
  'splitagent.html':['studio/split-analysis.css','studio/split-analysis.js'],
};
const additionalUrls = new Set(Object.values(pagesWithAdditionalAssets).flat().map(path => new URL(path, self.registration.scope).href));
const lazyUrls=new Set(groups.flatMap(group=>group.lazy||[]).map(path=>new URL(path,self.registration.scope).href));
const runtimeHashes=new Map(groups.flatMap(group=>Object.entries(group.runtime||{})).map(([path,digest])=>[new URL(path,self.registration.scope).href,digest]));
async function matchesRuntime(response,url) {
  if(!response?.ok || response.status===206) return false;
  const bytes=await response.clone().arrayBuffer();
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('')===runtimeHashes.get(url);
}
async function loadRuntime(url) {
  const current=await caches.open(cacheName), hit=await current.match(url);
  if(hit)return hit;
  for(const key of await caches.keys()) {
    if(key===cacheName || !key.startsWith(prefix) || key.startsWith(prefix+'models-'))continue;
    const saved=await caches.match(url,{cacheName:key});
    if(await matchesRuntime(saved,url))return saved;
  }
  let fresh=await fetch(url,{cache:'force-cache'});
  if(!await matchesRuntime(fresh,url)) {
    if(!fresh.ok)throw Error('Document runtime is unavailable.');
    fresh=await fetch(url,{cache:'reload'});
    if(!await matchesRuntime(fresh,url))throw Error('Document runtime is outdated.');
  }
  await current.put(url,fresh.clone()).catch(()=>{});
  return fresh;
}
self.addEventListener('message',event=>{
  if(event.data==='cache-used-pdf-runtime' && runtimeHashes.size) {
    event.waitUntil(Promise.all([...runtimeHashes.keys()].map(loadRuntime)).catch(()=>{}));
  }
});
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(cacheName);
  await cache.addAll([...urls].map(url=>new Request(url,{cache:'reload'})));
  for (const [page, assets] of Object.entries(pagesWithAdditionalAssets)) {
    const shell = await cache.match(new URL(page, self.registration.scope).href);
    const markup = await shell.text();
    const included = assets.filter(asset => markup.includes('"' + asset + '"'));
    await cache.addAll(included.map(asset => new Request(new URL(asset, self.registration.scope), {cache:'reload'})));
  }
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for (const key of await caches.keys()) {
    if (!key.startsWith(prefix) || key === cacheName || key === modelCacheName) continue;
    if(runtimeHashes.size && !key.startsWith(prefix+'models-')) {
      // An already installed reader must keep opening documents across a shell update.
      try {
        const current=await caches.open(cacheName);
        for(const url of runtimeHashes.keys()) {
          if(await current.match(url))continue;
          const previous=await caches.match(url,{cacheName:key});
          if(await matchesRuntime(previous,url))await current.put(url,previous);
        }
      } catch {continue;}
    }
    if (compatibleShells.includes(key)) {
      // Keep an already-downloaded language pack usable offline, even on a full device.
      try {
        const previous = await caches.open(key);
        const models = await caches.open(modelCacheName);
        for (const request of await previous.keys()) {
          if (!lazyUrls.has(request.url) || await models.match(request)) continue;
          const response = await previous.match(request);
          if (response?.ok && response.status !== 206) await models.put(request, response);
        }
      } catch { continue; }
    }
    await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);url.search='';url.hash='';
  if(url.href===self.registration.scope)url.pathname+='index.html';
  if(runtimeHashes.has(url.href)) {event.respondWith(loadRuntime(url.href));return;}
  const lazy=lazyUrls.has(url.href)||additionalUrls.has(url.href);
  if(!lazy&&!urls.has(url.href))return;
  event.respondWith((async()=>{
    const model = lazyUrls.has(url.href);
    const cache=await caches.open(model ? modelCacheName : cacheName);
    const cached=await cache.match(url.href);
    if (url.href === editionUrl) {
      // The issue can change without a new application release.
      try {
        const response = await fetch(event.request, {cache:'no-store'});
        if (response.ok && response.status !== 206) {
          const issue = await response.clone().json();
          if (['fresh', 'stale'].includes(issue?.status) && Array.isArray(issue.items) && issue.items.length
              && /^\d{4}-\d\d-\d\d$/.test(issue.date)) {
            const previous = cached && await cached.clone().json().catch(() => null);
            if (previous && (previous.date > issue.date ||
                (previous.date === issue.date && previous.status === 'fresh' && issue.status !== 'fresh'))) return cached;
            await cache.put(url.href, response.clone()).catch(() => {});
            return response;
          }
        }
        if (!cached) return response;
      } catch (error) {
        if (!cached) throw error;
      }
      return cached;
    }
    if(cached)return cached;
    if (model) {
      for (const key of compatibleShells) {
        const saved = await caches.match(url.href, {cacheName:key});
        if (saved) return saved;
      }
    }
    const response=await fetch(event.request);
    if(lazy&&response.ok&&response.status!==206)await cache.put(url.href,response.clone()).catch(()=>{});
    return response;
  })());
});
