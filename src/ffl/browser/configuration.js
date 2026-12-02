// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2025-2026 FastFileLink contributors

import { BrowserAssets } from './assets.js';
import { SourceTreeFs } from './filesystem.js';

// Install the SDK-owned Browser addon and native configuration before FFL starts.
// The caller supplies intent; the guest owns filesystem and addon activation.
export class GuestConfiguration {
  static DIRECTORY = '/root/.fastfilelink';

  static _MOUNT_POINT = '/ffl-configuration';

  static _BROWSER_ADDON_URL = new URL('./addons/Browser.py', import.meta.url);

  static _requireObject(value, name) {
    if (value === null || typeof value !== 'object'
        || (Object.getPrototypeOf(value) !== Object.prototype
          && Object.getPrototypeOf(value) !== null)) {
      throw new TypeError(`${name} must be an object`);
    }
  }

  static _requireKeys(value, allowed, name) {
    this._requireObject(value, name);

    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) {
        throw new TypeError(`Unknown ${name} option: ${key}`);
      }
    }
  }

  static _file(filename, value, name) {
    const json = JSON.stringify(value, (key, entry) => {
      if (entry === undefined || typeof entry === 'function' || typeof entry === 'symbol'
          || (typeof entry === 'number' && !Number.isFinite(entry))) {
        throw new TypeError(`${name} contains a non-JSON value`);
      }

      return entry;
    }, 2);

    return new File([json + '\n'], filename, { type: 'application/json' });
  }

  static _brandFile(brand) {
    this._requireObject(brand, 'configuration.brand');
    return this._file('brand.json', brand, 'configuration.brand');
  }

  static _iceFile(ice) {
    this._requireKeys(ice, ['servers'], 'configuration.ice');
    if (!Array.isArray(ice.servers) || ice.servers.length === 0) {
      throw new TypeError('configuration.ice.servers must be a non-empty array');
    }

    for (const server of ice.servers) {
      this._requireKeys(server, ['urls', 'username', 'credential'], 'ICE server');
      const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
      if (urls.length === 0 || !urls.every((url) => typeof url === 'string' && /^(stun|stuns|turn|turns):.+/.test(url))) {
        throw new TypeError('ICE server urls must contain STUN or TURN URLs');
      }

      for (const key of ['username', 'credential']) {
        if (key in server && typeof server[key] !== 'string') {
          throw new TypeError(`ICE server ${key} must be a string`);
        }
      }
    }

    return this._file('ice.json', { ice_servers: ice.servers }, 'configuration.ice');
  }

  constructor(configuration) {
    GuestConfiguration._requireKeys(configuration, ['brand', 'ice'], 'configuration');
    this._files = [GuestConfiguration._file('addons.json', { extra_addons: ['Browser'] }, 'Browser addon')];

    if ('brand' in configuration) {
      this._files.push(GuestConfiguration._brandFile(configuration.brand));
    }

    if ('ice' in configuration) {
      this._files.push(GuestConfiguration._iceFile(configuration.ice));
    }
  }

  get environment() {
    return { FFL_STORAGE_LOCATION: GuestConfiguration.DIRECTORY };
  }

  async install(vm, signal = null) {
    const source = await BrowserAssets.loadBytes(GuestConfiguration._BROWSER_ADDON_URL, 'Browser addon', signal);
    signal?.throwIfAborted();

    const addon = new File([source], 'Browser.py');
    const assets = await SourceTreeFs.create([...this._files, addon]);
    const mount = await vm.mount(GuestConfiguration._MOUNT_POINT, assets, { readOnly: true });

    try {
      const result = await vm.exec('/bin/sh', [
        '-c',
        'umask 077; mkdir -p "$1/addons" && cp "$2"/*.json "$1/"'
          + ' && cp "$2/Browser.py" "$1/addons/Browser.py"'
          + ' && chmod 600 "$1"/*.json "$1/addons/Browser.py"',
        'sh',
        GuestConfiguration.DIRECTORY,
        GuestConfiguration._MOUNT_POINT,
      ], { user: 'root' });
      if (result.exitCode !== 0) {
        throw new Error(`Could not install FFL configuration: ${result.stderr.trim()}`);
      }
    } finally {
      await mount.unmount();
    }
  }
}
