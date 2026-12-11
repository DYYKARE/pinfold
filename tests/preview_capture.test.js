const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('a sleeping tab is never activated or captured, a normal tab still is', async () => {
  const sw = loadPreviewCapture({ 2: { status: 'complete' } });
  const sleeping = { id: 1, discarded: true, url: 'https://a.example/' };
  const awake = { id: 2, discarded: false, url: 'https://b.example/' };

  await sw.capturePreviewImages([sleeping, awake], 7, null);

  assert.deepEqual(sw.activated, [2]);
  assert.equal(sw.captures, 1);
  assert.equal(sleeping.previewImage, undefined);
  assert.equal(awake.previewImage, 'data:image/jpeg;base64,shot');
});

test('a tab that is still loading is captured after it reports complete', async () => {
  const sw = loadPreviewCapture({ 3: { status: 'loading' } });
  const loading = { id: 3, url: 'https://c.example/' };

  const capture = sw.capturePreviewImages([loading], 7, null);
  await waitUntil(() => sw.listeners.length === 1);
  assert.equal(sw.captures, 0);
  sw.listeners[0](3, { status: 'complete' });
  await capture;

  assert.equal(sw.captures, 1);
  assert.equal(sw.listeners.length, 0);
  assert.equal(loading.previewImage, 'data:image/jpeg;base64,shot');
});

test('the page that was in front comes back after capturing', async () => {
  const sw = loadPreviewCapture({ 4: { status: 'complete' } });
  const front = { id: 9, url: 'https://front.example/' };

  await sw.capturePreviewImages([{ id: 4, url: 'https://d.example/' }], 7, front);

  assert.deepEqual(sw.activated, [4, 9]);
});

// Runs the service worker with stub chrome APIs and returns
// capturePreviewImages plus a record of what it did.
function loadPreviewCapture(tabStates) {
  const stubEvent = { addListener() {} };
  const record = { activated: [], captures: 0, listeners: [] };
  const sandbox = {
    console,
    URL,
    setTimeout,
    clearTimeout,
    importScripts() {},
    chrome: {
      runtime: { onInstalled: stubEvent, onStartup: stubEvent, onMessage: stubEvent, getURL: (p) => 'chrome-extension://id/' + p },
      contextMenus: { onClicked: stubEvent },
      commands: { onCommand: stubEvent },
      storage: { onChanged: stubEvent },
      windows: { async update() {} },
      tabs: {
        onCreated: stubEvent,
        onUpdated: {
          addListener(fn) { record.listeners.push(fn); },
          removeListener(fn) { record.listeners = record.listeners.filter(l => l !== fn); }
        },
        async get(id) { return { id, ...tabStates[id] }; },
        async update(id) { record.activated.push(id); return { id }; },
        async captureVisibleTab() { record.captures += 1; return 'data:image/jpeg;base64,shot'; }
      }
    }
  };
  const src = fs.readFileSync(path.join(__dirname, '..', 'background', 'service_worker.js'), 'utf8');
  vm.runInNewContext(src + '\n;globalThis.__capturePreviewImages = capturePreviewImages;', sandbox);
  // Forget the listeners the worker registers for itself when it loads.
  record.listeners = [];
  return {
    capturePreviewImages: sandbox.__capturePreviewImages,
    get activated() { return record.activated; },
    get captures() { return record.captures; },
    get listeners() { return record.listeners; }
  };
}

async function waitUntil(check, timeoutMs = 2000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out');
    await new Promise(r => setTimeout(r, 10));
  }
}
