'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require('playwright');

const contentTypes = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.mjs':'text/javascript',
  '.wasm':'application/wasm', '.css':'text/css', '.json':'application/json',
  '.webmanifest':'application/manifest+json', '.png':'image/png', '.txt':'text/plain; charset=utf-8'
};
const editions = {
  finance: {entry:'evidence-review.html', other:'splitagent.html', exclusive:'studio/finance-notebook-csv.mjs'},
  split: {entry:'splitagent.html', other:'evidence-review.html', exclusive:'studio/split-backup.js'}
};

async function server(directory, mount) {
  const root = path.resolve(directory);
  const app = http.createServer((req,res) => {
    const pathname = new URL(req.url,'http://localhost').pathname;
    const target = path.resolve(root, pathname.slice(mount.length) || 'index.html');
    if (!pathname.startsWith(mount) || !target.startsWith(root + path.sep) ||
        !fs.existsSync(target) || !fs.statSync(target).isFile()) return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':contentTypes[path.extname(target)] || 'application/octet-stream','Cache-Control':'no-store'});
    fs.createReadStream(target).pipe(res);
  });
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  return {app,base:'http://127.0.0.1:' + app.address().port + mount};
}

async function check(browser, product, directory, mount) {
  const {app,base} = await server(directory,mount);
  const context = await browser.newContext({acceptDownloads:true,viewport:{width:390,height:844}});
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror',error => errors.push(error.message));
  try {
    const {entry,other,exclusive} = editions[product];
    await page.goto(base);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, {timeout:15000});
    const details = await page.evaluate(async () => {
      const url = document.querySelector('link[rel=manifest]').href;
      const manifest = await (await fetch(url)).json();
      const registration = await navigator.serviceWorker.ready;
      const entries = await Promise.all((await caches.keys()).map(async key =>
        (await (await caches.open(key)).keys()).map(req => req.url)));
      return {scope:registration.scope,manifestPaths:['scope','start_url'].map(k => new URL(manifest[k],url).href),
        shell:entries.flat(),runtime:document.querySelector('meta[name=studio-runtime]').content};
    });
    assert.deepEqual(details.manifestPaths,[base,base]);
    const devtools=await context.newCDPSession(page);
    const identity=await devtools.send('Page.getAppId');
    assert.equal(identity.appId,base,'The browser must identify this installation by its actual deployment directory.');
    await devtools.detach();
    assert.equal(details.scope,base);
    assert.equal(details.runtime,'device');
    for (const name of ['index.html',entry,exclusive,'studio/document-ocr.js'])
      assert.ok(details.shell.includes(base + name),name + ' not cached');
    assert.ok(!details.shell.some(url => product === 'finance' ? /\/split|\/bge\//.test(url.slice(base.length-1)) :
      /financial-|finance-notebook|pdf\.min|evidence-review/.test(url.slice(base.length))));
    assert.equal((await page.request.get(base + other)).status(),404);
    const lazy = product === 'split' ? 'studio/vendor/bge/vocab.txt' : 'studio/vendor/ocr/eng.traineddata.gz';
    const length = await page.evaluate(async url => (await (await fetch(url)).arrayBuffer()).byteLength, base + lazy);
    assert.ok(length > 1000);
    await context.setOffline(true);
    await page.reload();
    assert.equal(await page.evaluate(async url => (await (await fetch(url)).arrayBuffer()).byteLength,base + lazy),length);
    if (product === 'finance') {
      await page.locator('#report-example').click();
      await page.locator('#notebook-save').click();
      await page.locator('#notebook-open').click();
      await page.locator('#notebook-format').selectOption('csv');
      const pending = page.waitForEvent('download');
      await page.locator('#notebook-export').click();
      const file = await pending;
      const csv = fs.readFileSync(await file.path(),'utf8');
      assert.match(csv,/Alphabet/);
      await page.goto(base + entry);
      assert.match(await page.locator('#notebook-count').innerText(),/1/);
      await context.setOffline(false);
      // Exercise the retained case link without sending browsing data outside this test.
      const external = 'https://shuboyu0520.github.io/report-evidence-workbench/archive-review.html';
      await page.route(external,route => route.fulfill({body:'case archive fixture',contentType:'text/plain'}));
      for (const hash of ['#cohort=expedia-replay&case=E09', '#cohort=amd&case=AMD01']) {
        const url = base + entry + '?unused=local-only' + hash;
        await page.goto(url);
        const link = page.locator('#linked-case-link');
        await link.waitFor();
        assert.equal(page.url(), url);
        assert.equal(await link.evaluate(a=>a.href), external + hash);
        await link.click();
        await page.waitForURL(external + hash);
      }
      await page.goto(base + entry + '?unused=local-only#cohort=tech&case=sample');
      await page.waitForURL(external + '#cohort=tech&case=sample');
    } else {
      await page.locator('#open-activities').click();
      await page.locator('#activity-name').fill('周末列车');
      await page.locator('#create-activity button').click();
      await page.locator('#wallet-title').getByText('周末列车').waitFor();
      await page.locator('#add-first-member').click();
      await page.locator('#member-name').fill('组织者'); await page.locator('#add-member').click();
      await page.locator('#member-list').getByText('组织者',{exact:true}).waitFor();
      await page.locator('#close-members').click();
      await page.locator('#open-backup').click();
      const pending = page.waitForEvent('download');
      await page.locator('#save-backup').click();
      const file = await pending;
      assert.match(fs.readFileSync(await file.path(),'utf8'),/组织者/);
      await page.goto(base + entry + new URL(page.url()).search);
      await page.locator('#wallet-title').getByText('周末列车').waitFor();
    }
    assert.deepEqual(errors,[]);
    console.log('PASS',product,mount,'manifest, isolation, worker, cached model, offline workflow, persisted document/ledger');
  } finally {
    await context.close();
    app.closeAllConnections();
    await new Promise(resolve=>app.close(resolve));
  }
}

async function main() {
  const [finance,split] = process.argv.slice(2);
  if (!finance || !split) throw Error('Pass the two built directories: finance split.');
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  try {
    for (const mount of ['/','/projects/trial/']) {
      await check(browser,'finance',finance,mount);
      await check(browser,'split',split,mount);
    }
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
