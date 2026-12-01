// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2025-2026 FastFileLink contributors

import assert from 'node:assert/strict';
import test from 'node:test';

import { RelayNode, RelaySelection } from '../../src/ffl/browser/relay_selection.js';

test('a configured Bore domain derives its paired Wisp endpoint', () => {
  assert.deepEqual(RelayNode.from('33.fastfilelink.com'), {
    domain: '33.fastfilelink.com',
    wisp: 'wss://wisp.33.fastfilelink.com/',
  }, 'The same relay domain should be used for Bore and Wisp');
});

test('a custom endpoint cannot be paired with multiple unspecified Bore nodes', async () => {
  await assert.rejects(RelaySelection.resolve({
    wisp: ['wss://wisp.33.fastfilelink.com/', 'wss://wisp.81.fastfilelink.com/'],
  }), /candidate list/, 'A VM must not silently choose a Wisp independently of Bore');
});

test('an explicit candidate list cannot be mixed with remote discovery', async () => {
  await assert.rejects(RelaySelection.resolve({
    tunnels: ['33.fastfilelink.com'],
    tunnelsAPI: 'https://fastfilelink.com/api/tunnels',
  }), /Choose tunnel discovery/, 'Conflicting network configuration should fail before boot');
});

test('a canonical Wisp hostname cannot be paired with a different Bore node', () => {
  assert.throws(() => RelayNode.from({
    domain: '33.fastfilelink.com',
    wisp: 'wss://wisp.81.fastfilelink.com/',
  }), /does not match/, 'Reject contradictory Bore/Wisp configuration before probing');
});
