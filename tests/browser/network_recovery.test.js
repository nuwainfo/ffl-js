// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import { HeadlessBrowser, RepositoryServer } from './harness.js';
import { RelayFixture } from './relay_fixture.js';

const BROWSER = HeadlessBrowser.executable();

test('the actual unkernel backend reconnects on a new guest TCP connection after socket loss', {
  skip: BROWSER === null && 'set FFL_TEST_BROWSER',
  timeout: 60000,
}, async (context) => {
  const server = await RepositoryServer.start();
  context.after(() => server.close());
  const fixture = await RelayFixture.start();
  context.after(() => fixture.close());
  const browser = await HeadlessBrowser.launch(BROWSER);
  context.after(() => browser.close());
  const page = await browser.openPage(`${server.origin}/tests/browser/share.html`);

  const states = await page.evaluate(`(async () => {
    const { BrowserAssets } = await import('/src/ffl/browser/assets.js');
    const { GuestNetwork } = await import('/src/ffl/browser/network.js');
    const sdk = await BrowserAssets.loadSDK(BrowserAssets.DEFAULTS.sdk);
    const monitor = new GuestNetwork(sdk, ${JSON.stringify(fixture.candidates[2].wisp)}, () => {});
    const states = [];
    monitor.subscribe((state) => states.push(state));
    const connect = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Expected fixture socket closure')), 15000);
      monitor.backend.connect({ host: 'example.test', port: 443 }, {
        onConnect() {}, onData() {}, onEnd() {}, onDrain() {},
        onClose(error) {
          clearTimeout(timer);
          if (!error) {
            reject(new Error('Expected connection loss'));
          } else {
            resolve();
          }
        },
      });
    });

    try {
      await connect();
      await connect();
      return states;
    } finally {
      monitor.backend.close();
    }
  })()`);
  assert.deepEqual(states, ['connecting', 'connected', 'disconnected', 'connected', 'disconnected']);
  assert.equal(fixture.requests.filter((path) => path === '/fast/').length, 2);
});
