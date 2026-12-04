'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

test('daily issue refreshes online, survives offline and cannot regress to an older issue', async () => {
  const scope = 'https://example.test/products/';
  const events = {};
  let stored, next;
  const cache = {match:async () => stored?.clone(), put:async (_, response) => { stored = response; }};
  const worker = {
    self:{registration:{scope}, addEventListener:(event, handler) => { events[event] = handler; }},
    URL, caches:{open:async () => cache},
    fetch:async () => { if (!next) throw Error('offline'); return next.clone(); },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../docs/studio-sw.js'), 'utf8'), worker);
  const url = scope + 'studio/finance-daily.json';
  async function read() {
    let pending;
    events.fetch({request:new Request(url), respondWith:promise => { pending = promise; }});
    return (await pending).json();
  }
  const issue = (date, status = 'fresh') => ({date, status, items:[{title:'发行公告'}]});
  const current = issue('2026-12-04');
  stored = Response.json(issue('2026-12-03'));
  next = Response.json(current);
  assert.deepEqual(await read(), current);
  for (const reply of [undefined, new Response('maintenance', {status:503}),
    new Response('invalid'), Response.json(issue('2026-12-03')), Response.json(issue('2026-12-04', 'stale'))]) {
    next = reply;
    assert.deepEqual(await read(), current);
  }
});
