// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2025-2026 FastFileLink contributors

import assert from 'node:assert/strict';
import test from 'node:test';

import { BrowserShareFlow, HeadlessBrowser } from './harness.js';

class ConfiguredShareFlow {
  static BRAND = {
    title: 'FFL Browser Studio',
    whiteLabelName: 'FFL Browser Studio',
    backgroundColor: '#ffffff',
    headerColor: '#172554',
    headerTextColor: '#ffffff',
    footerColor: '#172554',
    footerTextColor: '#ffffff',
    normalTextColor: '#172554',
    enhanceTextColor: '#2563eb',
    footerAlign: 'center',
    navItems: [{ text: 'Studio', link: 'https://example.com/' }],
  };

  static ICE = {
    servers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
  };

  static async inspectRecipient(browser, link) {
    const recipient = await browser.openPage(link);
    await recipient.waitFor(`document.title === ${JSON.stringify(this.BRAND.title)}`, 30000);
    assert.equal(await recipient.evaluate('document.title'), this.BRAND.title,
      'The actual recipient page should use the configured brand');
  }

  static async run(executable) {
    const text = `Configured browser share ${Date.now()}`;
    const configuration = {
      brand: this.BRAND,
      ice: this.ICE,
    };

    await BrowserShareFlow.run(
      executable,
      () => `shareText(${JSON.stringify(text)}, 'configured.txt', { forceRelay: true })`,
      Buffer.from(text),
      { configuration, tunnels: JSON.parse(process.env.FFL_TEST_TUNNELS) },
      async (browser, _page, started) => {
        console.log('Configured share is ready; checking the recipient page');
        await this.inspectRecipient(browser, started.link);
        console.log('Recipient branding verified; downloading the file');
      },
    );
  }
}

const BROWSER = HeadlessBrowser.executable();

test('a developer configures recipient branding and ICE servers for a browser share', {
  skip: (BROWSER === null && 'set FFL_TEST_BROWSER') || (!process.env.FFL_TEST_TUNNELS && 'set FFL_TEST_TUNNELS'),
  timeout: 300000,
}, async () => {
  await ConfiguredShareFlow.run(BROWSER);
});
