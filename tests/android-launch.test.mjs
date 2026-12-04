import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../dist/android-launch.js', import.meta.url), 'utf8');
const afterPromises = () => new Promise(resolve => setImmediate(resolve));

function launch({platform = 'Android', userAgent = '', installed = false, enabled = true, permission = 'prompt', refuse = false} = {}) {
  const links = [], listeners = new Map(), requests = [];
  const root = {dataset: {}, async requestFullscreen(options) {
    requests.push(options.navigationUI);
    if (refuse) throw new Error('Fullscreen rejected');
    document.fullscreenElement = root;
  }};
  const document = {
    documentElement: root, head: {append: link => links.push(link)}, createElement: () => ({}),
    fullscreenEnabled: enabled, fullscreenElement: null,
    addEventListener(type, listener, capture) { assert.equal(capture, true); listeners.set(type, listener); },
    removeEventListener(type, listener) { if (listeners.get(type) === listener) listeners.delete(type); }
  };
  runInNewContext(source, {
    document, navigator: {userAgentData: {platform}, userAgent, permissions: {async query() {return {state: permission};}}},
    window: {matchMedia: () => ({matches: installed})}
  });
  return {links, requests, document, tap({manual = false, trusted = true} = {}) {
    listeners.get('click')?.({isTrusted: trusted, target: {closest: () => manual}});
  }};
}

test('Android launch requests an installable fullscreen window and leaves other platforms alone', async () => {
  const desktop = launch({platform: 'Linux', permission: 'granted'});
  desktop.tap();
  assert.equal(desktop.links.length, 0);
  assert.deepEqual(desktop.requests, []);
  const installed = launch({installed: true, platform: '', userAgent: 'Mobile; Android'});
  installed.tap();
  assert.equal(installed.links[0].rel, 'manifest');
  const manifest = JSON.parse(await readFile(new URL('../dist/' + installed.links[0].href, import.meta.url)));
  assert.equal(manifest.display, 'fullscreen');
  for (const icon of manifest.icons) await readFile(new URL('../dist/' + icon.src, import.meta.url));
  assert.deepEqual(installed.requests, []);
});

test('ordinary Android tab enters on its first genuine tap and respects a later manual exit', async () => {
  const game = launch();
  await afterPromises();
  game.tap({trusted: false});
  assert.deepEqual(game.requests, []);
  game.tap();
  assert.deepEqual(game.requests, ['hide']);
  await afterPromises();
  game.document.fullscreenElement = null;
  game.tap();
  assert.deepEqual(game.requests, ['hide']);
});

test('an existing fullscreen grant launches directly while a manual first tap stays with the game button', async () => {
  const allowed = launch({permission: 'granted'});
  const manual = launch({permission: 'granted'});
  manual.tap({manual: true});
  await afterPromises();
  allowed.tap();
  manual.tap();
  assert.deepEqual(allowed.requests, ['hide']);
  assert.deepEqual(manual.requests, []);
});

test('blocked or unsupported fullscreen does not interrupt the game or repeat on later taps', async () => {
  for (const enabled of [false, true]) {
    const game = launch({enabled, refuse: true});
    game.tap();
    await afterPromises();
    game.tap();
    assert.deepEqual(game.requests, enabled ? ['hide'] : []);
  }
});
