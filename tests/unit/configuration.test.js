// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2025-2026 FastFileLink contributors

import assert from 'node:assert/strict';
import test from 'node:test';

import { GuestConfiguration } from '../../src/ffl/browser/configuration.js';

test('a developer sets branding and ICE servers without specifying storage details', async () => {
  const brand = { title: 'Studio', headerColor: '#172554' };
  const servers = [{ urls: 'stun:stun.cloudflare.com:3478' }];
  const configuration = new GuestConfiguration({ brand, ice: { servers } });
  const files = new Map(await Promise.all(configuration._files.map(async (file) => [
    file.name, JSON.parse(await file.text()),
  ])));

  assert.deepEqual(files.get('brand.json'), brand, 'Preserve the requested branding');
  assert.deepEqual(files.get('ice.json'), { ice_servers: servers }, 'Translate ICE settings at the storage boundary');
});

test('browser configuration rejects unsupported categories and invalid options before boot', () => {
  for (const name of ['brand.json', '../brand.json', 'addons']) {
    assert.throws(() => new GuestConfiguration({ [name]: {} }), /Unknown configuration option/);
  }

  assert.throws(() => new GuestConfiguration({ brand: { title: undefined } }), /non-JSON value/);
  assert.throws(() => new GuestConfiguration({ ice: { ice_servers: [] } }), /Unknown configuration.ice option/);
  assert.throws(() => new GuestConfiguration({ ice: { servers: [] } }), /non-empty array/);
  assert.throws(() => new GuestConfiguration(null), /configuration must be an object/);
});
