// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2025-2026 FastFileLink contributors

import { SourceTreeFs } from './filesystem.js';

// Materialize native FFL JSON files in the isolated guest before FFL starts.
// The Core remains the owner of configuration schemas and feature policy.
export class GuestConfiguration {
  static DIRECTORY = '/root/.fastfilelink';

  static _MOUNT_POINT = '/ffl-configuration';

  static _FILENAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.json$/;

  constructor(configuration) {
    if (configuration === null || typeof configuration !== 'object'
        || (Object.getPrototypeOf(configuration) !== Object.prototype
          && Object.getPrototypeOf(configuration) !== null)) {
      throw new TypeError('configuration must map JSON filenames to JSON values');
    }

    this._files = Object.entries(configuration).map(([filename, value]) => {
      if (!GuestConfiguration._FILENAME.test(filename)) {
        throw new TypeError(`Invalid FFL configuration filename: ${filename}`);
      }

      const json = JSON.stringify(value, (key, entry) => {
        if (entry === undefined || typeof entry === 'function' || typeof entry === 'symbol'
            || (typeof entry === 'number' && !Number.isFinite(entry))) {
          throw new TypeError(`Configuration file ${filename} contains a non-JSON value`);
        }

        return entry;
      }, 2);
      return new File([json + '\n'], filename, { type: 'application/json' });
    });
  }

  get environment() {
    return this._files.length === 0 ? {} : {
      FFL_STORAGE_LOCATION: GuestConfiguration.DIRECTORY,
    };
  }

  async install(vm) {
    if (this._files.length === 0) {
      return;
    }

    const assets = await SourceTreeFs.create(this._files);
    const mount = await vm.mount(GuestConfiguration._MOUNT_POINT, assets, { readOnly: true });

    try {
      const result = await vm.exec('/bin/sh', [
        '-c',
        'umask 077; mkdir -p "$1" && cp "$2"/*.json "$1/" && chmod 600 "$1"/*.json',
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
