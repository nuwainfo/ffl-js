// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2025-2026 FastFileLink contributors

import assert from 'node:assert/strict';
import test from 'node:test';

import { HeadlessBrowser, RepositoryServer } from './harness.js';

class BrowserAddonFlow {
  static async run(context, executable) {
    const server = await RepositoryServer.start();
    context.after(() => server.close());
    const browser = await HeadlessBrowser.launch(executable);
    context.after(() => browser.close());
    const page = await browser.openPage(`${server.origin}/tests/browser/share.html`);
    await page.waitFor('window.shareProbe');

    const configuration = { brand: { title: 'Studio' }, ice: { servers: [{ urls: 'stun:stun.cloudflare.com:3478' }] } };
    const installed = await page.evaluate(`(async () => {
      const { BrowserAssets, createFFL } = await import('/src/ffl/browser/index.js');
      const client = await createFFL({
        wisp: BrowserAssets.DEFAULTS.wisp,
        configuration: ${JSON.stringify(configuration)},
      });

      try {
        const result = await client.vm.exec('/bin/sh', [
          '-c',
          'cd /root/.fastfilelink && test -f addons/Browser.py && cat addons.json && cat brand.json && cat ice.json',
        ], { user: 'root' });
        const addon = await client.vm.exec('/bin/cat', ['/root/.fastfilelink/addons/Browser.py'], { user: 'root' });
        const expected = await fetch('/src/ffl/browser/addons/Browser.py');

        return {
          exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr,
          addonExitCode: addon.exitCode, addonSource: addon.stdout, expectedSource: await expected.text(),
        };
      } finally {
        await client.close();
      }
    })()`);

    assert.equal(installed.exitCode, 0, 'Preparing the SDK must install the enabled Browser addon alongside branding and ICE configuration: ' + installed.stderr);
    assert.match(installed.stdout, /"extra_addons":\s*\[\s*"Browser"\s*\]/, 'Enable the external Browser addon');
    assert.match(installed.stdout, /"title":\s*"Studio"/, 'Preserve the developer\'s branding');
    assert.match(installed.stdout, /"ice_servers"/, 'Preserve the developer\'s ICE configuration');

    assert.equal(installed.addonExitCode, 0, 'The installed Browser addon should be readable in the guest');
    assert.equal(installed.addonSource, installed.expectedSource, 'Install the exact SDK-owned Python backend');
  }
}

const BROWSER = HeadlessBrowser.executable();

test('a browser developer prepares FFL with the Browser addon and optional settings', {
  skip: BROWSER === null && 'set FFL_TEST_BROWSER',
  timeout: 180000,
}, async (context) => {
  await BrowserAddonFlow.run(context, BROWSER);
});
