// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { ShareWakeLock } from '../../docs/share_wake_lock.js';

// Test the lifecycle at the browser API boundary; the live Playground test
// also attempts the actual browser API during a real share.
class Screen extends EventTarget {
  constructor() {
    super();
    this.visibilityState = 'visible';
  }

  setVisibility(state) {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

class Lock extends EventTarget {
  constructor() {
    super();
    this.released = false;
  }

  async release() {
    this.released = true;
    this.dispatchEvent(new Event('release'));
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('a share keeps the visible screen awake, reacquires on return, and releases on stop', async () => {
  const screen = new Screen();
  const locks = [];
  const log = [];
  const platform = { wakeLock: { async request(type) {
    assert.equal(type, 'screen');
    const lock = new Lock();
    locks.push(lock);
    return lock;
  } } };
  const sharing = new ShareWakeLock((message) => log.push(message), screen, platform);
  assert.equal(locks.length, 0, 'An idle page must not acquire a lock');
  sharing.start();
  await settle();
  assert.equal(locks.length, 1);
  assert.equal(locks[0].released, false);

  screen.setVisibility('hidden');
  await settle();
  assert.equal(locks[0].released, true);
  screen.setVisibility('visible');
  await settle();
  assert.equal(locks.length, 2);
  assert.equal(locks[1].released, false);

  await sharing.close();
  assert.equal(locks[1].released, true);
  screen.setVisibility('hidden');
  screen.setVisibility('visible');
  await settle();
  assert.equal(locks.length, 2, 'A stopped share must not reacquire a lock');
  assert.deepEqual(log, [
    'Screen wake lock: acquired', 'Screen wake lock: released',
    'Screen wake lock: acquired', 'Screen wake lock: released',
  ]);
});

test('a pending wake lock cannot survive a stopped share', async () => {
  const screen = new Screen();
  const lock = new Lock();
  let grant;
  const platform = { wakeLock: { request: () => new Promise((resolve) => { grant = resolve; }) } };
  const sharing = new ShareWakeLock(() => {}, screen, platform);
  sharing.start();
  await sharing.close();

  grant(lock);
  await settle();
  assert.equal(lock.released, true, 'Release a lock granted after stop');
});

test('sharing can proceed without screen wake lock permission or support', async () => {
  const screen = new Screen();
  const log = [];
  const unsupported = new ShareWakeLock((message) => log.push(message), screen, {});
  unsupported.start();
  await unsupported.close();

  const denied = new ShareWakeLock((message) => log.push(message), screen, {
    wakeLock: { async request() { throw new Error('Permission denied'); } },
  });
  denied.start();
  await settle();
  await denied.close();
  assert.deepEqual(log, ['Screen wake lock: unavailable', 'Screen wake lock: request failed: Permission denied']);
});
