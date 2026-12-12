// SPDX-License-Identifier: Apache-2.0
//
// FastFileLink JavaScript binding - Fast, no-fuss file sharing
// Copyright (C) 2025-2026 FastFileLink contributors
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { BINARY_SHA256, BINARY_URL } from '../_operations.js';

// Runtime assets for the browser: the unkernel SDK module, its kernel, the
// Alpine image FFL runs in, and ffl.com. Every default is pinned: the SDK by
// its immutable npm version, the binaries by SHA-256.
export class BrowserAssets {
  static UNKERNEL_VERSION = '0.2.0-261128-df6d726';

  static _UNKERNEL_DIST = `https://cdn.jsdelivr.net/npm/unkernel@${BrowserAssets.UNKERNEL_VERSION}/dist/`;

  static DEFAULTS = Object.freeze({
    wisp: 'wss://wisp.unkernel.dev:6680/',
    sdk: `${BrowserAssets._UNKERNEL_DIST}web.mjs`,
    kernel: Object.freeze({
      url: `${BrowserAssets._UNKERNEL_DIST}unkernel.wasm`,
      sha256: '820bc1d4e6d38f09b4e258de42278f5e02d3bb4ab694961163f8dffc9e4e9f12',
    }),
    distro: Object.freeze({
      // Ship the verified upstream image with the SDK instead of relying on a public mirror.
      url: new URL('./runtime-assets/unkernel/0.2.0-261128-df6d726/alpine.erofs', import.meta.url).href,
      sha256: '9d6c94d4bede21d514c1648d82a148b9033445de5e9cf2016ac1ba272b8ce961',
    }),
    ffl: Object.freeze({ url: BINARY_URL.href, sha256: BINARY_SHA256 }),
  });

  static _hex(buffer) {
    return Array.from(new Uint8Array(buffer), (value) => value.toString(16).padStart(2, '0')).join('');
  }

  static async _sha256(bytes) {
    return BrowserAssets._hex(await crypto.subtle.digest('SHA-256', bytes));
  }

  static async _fetchBytes(url, label, signal) {
    const response = await fetch(url, { credentials: 'omit', signal });
    if (!response.ok) {
      throw new Error(`Could not load the ${label} from ${url}: HTTP ${response.status}`);
    }

    return new Uint8Array(await response.arrayBuffer());
  }

  // `spec` is a URL (string or URL), a Blob, bytes, or { url, sha256 }.
  // A spec with sha256 is verified; bytes and Blobs the caller passes are
  // trusted as given.
  static async loadBytes(spec, label, signal = null) {
    if (spec instanceof Uint8Array) {
      return spec;
    }

    if (spec instanceof ArrayBuffer) {
      return new Uint8Array(spec);
    }

    if (spec instanceof Blob) {
      return new Uint8Array(await spec.arrayBuffer());
    }

    if (typeof spec === 'string' || spec instanceof URL) {
      return BrowserAssets._fetchBytes(String(spec), label, signal);
    }

    if (spec === null || typeof spec !== 'object' || spec.url === undefined) {
      throw new TypeError(`The ${label} must be a URL, a Blob, bytes, or { url, sha256 }`);
    }

    const bytes = await BrowserAssets._fetchBytes(String(spec.url), label, signal);
    if (spec.sha256 === undefined) {
      return bytes;
    }

    const digest = await BrowserAssets._sha256(bytes);
    if (digest !== spec.sha256.toLowerCase()) {
      throw new Error(
        `The ${label} from ${spec.url} has SHA-256 ${digest}, expected ${spec.sha256}`,
      );
    }

    return bytes;
  }

  // `spec` is the SDK module itself (import('unkernel/web')) or its URL.
  static async loadSDK(spec) {
    if (typeof spec === 'string' || spec instanceof URL) {
      return import(String(spec));
    }

    if (typeof spec?.createKernel !== 'function') {
      throw new TypeError('The unkernel SDK must be its web module or the module URL');
    }

    return spec;
  }
}
