// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2025-2026 FastFileLink contributors

import assert from 'node:assert/strict';
import test from 'node:test';

import { HeadlessBrowser, RepositoryServer } from './harness.js';
import { RelayFixture } from './relay_fixture.js';

class RelaySelectionFlow {
  static BROWSER = HeadlessBrowser.executable();
  static OPTIONS = {
    skip: this.BROWSER === null && 'set FFL_TEST_BROWSER to a Chrome or Edge executable',
    timeout: 60000,
  };

  static async run(context, scenario) {
    const server = await RepositoryServer.start();
    context.after(() => server.close());
    const fixture = await RelayFixture.start();
    context.after(() => fixture.close());
    const browser = await HeadlessBrowser.launch(this.BROWSER);
    context.after(() => browser.close());
    const page = await browser.openPage(`${server.origin}/tests/browser/share.html`);
    await page.waitFor('window.shareProbe');

    await scenario(new this(page, fixture));
  }

  constructor(page, fixture) {
    this.page = page;
    this.fixture = fixture;
  }

  async select(options, cancel = false) {
    return this.page.evaluate(`(async () => {
      const { RelaySelection } = await import('/src/ffl/browser/relay_selection.js');
      const controller = new AbortController();
      const selection = RelaySelection.resolve({ ...${JSON.stringify(options)}, signal: controller.signal });
      if (${cancel}) {
        controller.abort();
      }

      return selection;
    })()`);
  }

  assertFastest(result) {
    const fastest = this.fixture.candidates[2];
    assert.equal(result.wisp, fastest.wisp, 'Use the fastest valid Wisp handshake');
    assert.equal(result.relay.domain, fastest.domain, 'Pin Bore to the winning Wisp node');

    assert.ok(result.relay.latencyMs >= 0, 'Report the observed handshake time');
  }
}

test('a browser discovers Bore relays and selects the fastest valid Wisp handshake', RelaySelectionFlow.OPTIONS, async (context) => {
  await RelaySelectionFlow.run(context, async (flow) => {
    flow.assertFastest(await flow.select({ tunnelsAPI: flow.fixture.api }));
    assert.ok(flow.fixture.requests.includes('/api/tunnels'), 'Discover nodes over real HTTP');
    assert.ok(!flow.fixture.requests.includes('/web/'), 'Do not probe WebTunnel nodes');
  });
});

test('a browser uses the configured candidate list without discovery', RelaySelectionFlow.OPTIONS, async (context) => {
  await RelaySelectionFlow.run(context, async (flow) => {
    flow.assertFastest(await flow.select({ tunnels: flow.fixture.candidates }));
    assert.ok(!flow.fixture.requests.includes('/api/tunnels'), 'Do not contact discovery for a fixed list');
  });
});

test('a browser reports failure when no configured node speaks Wisp v1', RelaySelectionFlow.OPTIONS, async (context) => {
  await RelaySelectionFlow.run(context, async (flow) => {
    await assert.rejects(flow.select({ tunnels: [flow.fixture.candidates[1]] }),
      /No Bore\/Wisp candidate/, 'An HTTP upgrade alone must not count as a usable Wisp node');
  });
});

test('a browser can cancel relay selection when the user stops booting', RelaySelectionFlow.OPTIONS, async (context) => {
  await RelaySelectionFlow.run(context, async (flow) => {
    await assert.rejects(flow.select({ tunnels: [flow.fixture.candidates[0]] }, true),
      /AbortError|aborted/i, 'Cancellation should surface rather than select another relay');
  });
});
