// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2025-2026 FastFileLink contributors

import assert from 'node:assert/strict';
import test from 'node:test';

import { GuestConfiguration } from '../../src/ffl/browser/configuration.js';

test('browser configuration rejects paths and non-JSON content before boot', () => {
  for (const filename of ['../brand.json', '/brand.json', 'folder/brand.json', 'brand.txt']) {
    assert.throws(() => new GuestConfiguration({ [filename]: {} }), /Invalid FFL configuration filename/);
  }

  assert.throws(() => new GuestConfiguration({ 'brand.json': { title: undefined } }), /non-JSON value/);
  assert.throws(() => new GuestConfiguration(null), /map JSON filenames/);
});
