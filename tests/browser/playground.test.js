// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2025-2026 FastFileLink contributors

import assert from 'node:assert/strict';
import test from 'node:test';

import * as ffl from '../../src/ffl/index.js';
import { BrowserShareFlow, HeadlessBrowser, RepositoryServer } from './harness.js';

class PlaygroundPage {
  constructor(page) {
    this.page = page;
  }

  async share(text) {
    await this.page.waitFor('["ready", "failed"].includes(document.getElementById("preloadStatus")?.dataset.state)', 120000);
    assert.ok(await this.page.evaluate('document.getElementById("preloadStatus").hidden'), 'Background preparation must not display a component counter');
    const preparation = await this.page.evaluate(`({ state: document.getElementById('preloadStatus').dataset.state, error: document.getElementById('errorReport').value })`);
    assert.equal(preparation.state, 'ready', `Runtime should prepare without a monolithic engine download: ${preparation.error}`);
    assert.equal(await this.page.evaluate('document.getElementById("selection").textContent'), 'No files selected.', 'Prepare the runtime before the user selects a file');
    await this.page.waitFor('crossOriginIsolated && typeof document.getElementById("files")?.onchange === "function"');
    await this.page.evaluate(`(() => {
      const input = document.getElementById('files');
      const transfer = new DataTransfer();
      transfer.items.add(new File([${JSON.stringify(text)}], 'playground.txt'));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
      document.getElementById('relay').checked = true;
    })()`);
    const selection = await this.page.evaluate('document.getElementById("selection").textContent');
    assert.match(selection, /playground\.txt/, 'The file picker should accept the selected file');
    await this.page.waitFor('!document.getElementById("share").disabled');
    await this.page.evaluate('document.getElementById("share").click()');

    await this.page.waitFor('!document.getElementById("linkBox").hidden || document.getElementById("dot").classList.contains("error")', 180000);
    const result = await this.page.evaluate(`({
      link: document.getElementById('link').value,
      relay: document.getElementById('relayInfo').textContent,
      error: document.getElementById('errorReport').value,
    })`);
    assert.match(result.link, /^https:\/\//, `Playground should create a link: ${result.error}`);
    assert.match(result.relay, /^Bore: /, 'The Playground should display the selected Bore in network settings');

    const diagnostics = await this.page.evaluate(`(() => {
      const relay = document.getElementById('relayInfo');
      const transport = document.getElementById('transport');
      const network = document.getElementById('advanced');
      return {
        insideSettings: network.contains(relay) && network.contains(transport),
        initiallyClosed: !network.open,
        relayVisible: relay.getClientRects().length > 0,
      };
    })()`);
    assert.ok(diagnostics.insideSettings, 'Network diagnostics must be inside Network settings');
    assert.ok(diagnostics.initiallyClosed && !diagnostics.relayVisible, 'Network details must stay hidden by default');

    await this.page.evaluate('document.querySelector("#advanced summary").click()');
    await this.page.waitFor('document.getElementById("relayInfo").getClientRects().length > 0');
    await this.page.evaluate('document.querySelector("#advanced summary").click()');

    await this.page.evaluate('document.getElementById("runtimeDetails").open = true');
    await this.page.waitFor('/ffl\\.com PID .* stdout/.test(document.getElementById("runtimeReport").value)');
    const report = await this.page.evaluate('document.getElementById("runtimeReport").value');
    assert.match(report, /Share session started: PID/, 'Show the actual FFL process during sharing');
    assert.match(report, /Screen wake lock: (acquired|unavailable|request failed)/, 'Attempt to keep the screen awake during a share');
    assert.ok(!report.includes(result.link), 'Do not expose the full sharing link in the diagnostic report');

    return result;
  }

  async interrupt() {
    await this.page.setOffline(true);
    await this.page.waitFor('navigator.onLine === false && document.getElementById("linkBox").hidden');
    assert.ok(await this.page.evaluate('document.getElementById("linkBox").hidden'), 'An interrupted share must not continue to offer its old link');
    assert.match(await this.page.evaluate('document.getElementById("status").textContent'), /interrupted/i);
    await this.page.setOffline(false);
    await this.page.waitFor('navigator.onLine === true');
    await this.page.waitFor('document.getElementById("status").textContent.includes("interrupted") || document.getElementById("status").textContent.includes("restored")', 20000);
    assert.ok(await this.page.evaluate('document.getElementById("linkBox").hidden'), 'Do not restore an interrupted link on an unverified network recovery');
  }

  async stop() {
    await this.page.evaluate('document.getElementById("stop").click()');
    await this.page.waitFor('document.getElementById("stop").disabled');
    await this.page.waitFor('/Final session state: PID/.test(document.getElementById("runtimeReport").value)');
    assert.ok(await this.page.evaluate('!document.getElementById("runtimeDetails").hidden'), 'Keep logs after the share ends');
    const report = await this.page.evaluate('document.getElementById("runtimeReport").value');
    if (report.includes('Screen wake lock: acquired')) {
      assert.match(report, /Screen wake lock: released/, 'Release the screen lock when sharing stops');
    }
  }
}

const BROWSER = HeadlessBrowser.executable();

test('a user opens the Playground, selects a file, shares and downloads it without configuring Wisp', {
  skip: BROWSER === null && 'set FFL_TEST_BROWSER to a Chrome or Edge executable',
  timeout: 300000,
}, async (context) => {
  const server = await RepositoryServer.start();
  context.after(() => server.close());
  const browser = await HeadlessBrowser.launch(BROWSER);
  context.after(() => browser.close());

  const address = process.env.FFL_TEST_PLAYGROUND_URL ?? `${server.origin}/docs/`;
  const page = await browser.openPage(address, async (page) => {
    await page.blockRequests([
      '*raw.githubusercontent.com/*', '*/ffl.com', '*mirror.unkernel.dev/*',
      `${server.origin}/docs/runtime-assets/*/part-000.bin`,
    ]);
  });
  const playground = new PlaygroundPage(page);
  const text = `Playground automatic relay test ${Date.now()}`;

  const { link, relay } = await playground.share(text);
  assert.ok(await page.evaluate(`performance.getEntriesByType('resource').some((entry) => new URL(entry.name).origin === location.origin && new URL(entry.name).pathname.endsWith('/browser/runtime-assets/unkernel/0.2.0-261128-df6d726/alpine.erofs') && entry.responseStatus === 200)`), 'The Playground should load the pinned Alpine image from its own origin, without the upstream mirror');
  if (!process.env.FFL_TEST_PLAYGROUND_URL) {
    assert.ok(await page.evaluate(`performance.getEntriesByType('resource').some((entry) => entry.name.startsWith('https://cdn.jsdelivr.net/') && entry.name.endsWith('/part-000.bin') && entry.responseStatus === 200)`), 'The engine should retry a failed primary segment using the CDN');
  }
  const domain = relay.split(' · ')[0].slice('Bore: '.length);
  assert.ok(new URL(link).hostname.endsWith(`.${domain}`), 'The link should use the selected Bore');
  const mode = await BrowserShareFlow.download(link, Buffer.from(text));
  assert.notEqual(mode, ffl.TransferMode.WEBRTC_P2P, 'The forced HTTP relay should carry the file');
  await playground.stop();
});

test('a mobile-sized Playground exposes a failed runtime download and allows retry', {
  skip: BROWSER === null && 'set FFL_TEST_BROWSER',
  timeout: 180000,
}, async (context) => {
  const server = await RepositoryServer.start();
  context.after(() => server.close());
  const browser = await HeadlessBrowser.launch(BROWSER);
  context.after(() => browser.close());

  const page = await browser.openPage(`${server.origin}/docs/`, async (page) => {
    await page.setViewport(390, 844);
    await page.blockRequests(['*/part-000.bin']);
  });

  await page.waitFor('document.getElementById("preloadStatus")?.dataset.state === "failed"', 120000);
  const diagnostic = await page.evaluate(`({
    visible: !document.getElementById('errorDetails').hidden && document.getElementById('errorDetails').open,
    text: document.getElementById('errorReport').value,
    viewport: innerWidth,
    retry: !document.getElementById('retryPreparation').hidden,
  })`);

  assert.equal(diagnostic.viewport, 390, 'Use a phone-sized viewport');
  assert.ok(diagnostic.visible, 'A failed download should be visible without developer tools');
  assert.match(diagnostic.text, /Could not prepare sharing engine.*part-000\.bin/s, 'Identify the actual failing segment');
  assert.match(diagnostic.text, /WebAssembly JSPI: true/, 'Include the browser capability check');
  assert.ok(diagnostic.retry, 'The user can retry a failed preparation');
  assert.match(diagnostic.text, /verified \d+\/24 segments/, 'Report how much of the engine was verified');

  await page.blockRequests([]);
  await page.evaluate('document.getElementById("retryPreparation").click()');
  await page.waitFor('document.getElementById("preloadStatus").dataset.state === "ready"', 120000);
  assert.ok(await page.evaluate('document.getElementById("errorDetails").hidden'), 'Successful retry clears the previous error');

  await page.evaluate('window.dispatchEvent(new ErrorEvent("error", { message: "Example runtime failure" }))');
  assert.match(await page.evaluate('document.getElementById("errorReport").value'), /Example runtime failure/,
    'Unexpected application errors also appear in the on-page report');
});

test('a sender sees an interrupted share rather than a stale link after losing connectivity', {
  skip: BROWSER === null && 'set FFL_TEST_BROWSER',
  timeout: 300000,
}, async (context) => {
  const server = await RepositoryServer.start();
  context.after(() => server.close());
  const browser = await HeadlessBrowser.launch(BROWSER);
  context.after(() => browser.close());

  const page = await browser.openPage(`${server.origin}/docs/`);
  const playground = new PlaygroundPage(page);
  await playground.share('Interrupted browser share');
  await playground.interrupt();
  await playground.stop();
});

test('a developer can discover recipient branding without expanding the main Playground layout', {
  skip: BROWSER === null && 'set FFL_TEST_BROWSER',
  timeout: 30000,
}, async (context) => {
  const server = await RepositoryServer.start();
  context.after(() => server.close());
  const browser = await HeadlessBrowser.launch(BROWSER);
  context.after(() => browser.close());

  const page = await browser.openPage(`${server.origin}/docs/`, async (page) => {
    await page.setViewport(390, 844);
  });
  const initial = await page.evaluate(`(() => {
    const section = document.getElementById('brandingHelp');
    return {
      collapsed: section?.open === false,
      label: section?.querySelector('summary')?.textContent.trim(),
      exampleVisible: Boolean(section?.querySelector('pre')?.getClientRects().length),
    };
  })()`);

  assert.equal(initial.label, 'Want to customize the download page?');
  assert.ok(initial.collapsed && !initial.exampleVisible, 'Keep the branding instructions compact by default');

  await page.evaluate('document.querySelector("#brandingHelp summary").click()');
  const expanded = await page.evaluate(`(() => {
    const section = document.getElementById('brandingHelp');
    return {
      open: section.open,
      example: section.querySelector('pre').textContent,
      exampleVisible: section.querySelector('pre').getClientRects().length > 0,
      reference: section.querySelector('a').href,
    };
  })()`);

  assert.ok(expanded.open && expanded.exampleVisible, 'Show the example when requested');
  assert.match(expanded.example, /configuration:\s*\{\s*brand:\s*\{/);
  assert.equal(expanded.reference, 'https://github.com/nuwainfo/ffl/wiki/White-label-Configuration');

  await page.evaluate('document.querySelector("#brandingHelp summary").click()');
  assert.ok(await page.evaluate('!document.getElementById("brandingHelp").open'), 'The developer can collapse the instructions again');
});
