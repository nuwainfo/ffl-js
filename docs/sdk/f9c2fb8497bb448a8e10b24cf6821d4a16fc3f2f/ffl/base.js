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

import { ShareSession } from './models.js';

// The share API both platforms expose. A subclass decides how sources reach
// FFL (`_prepareSources`, `_prepareBytes`), how FFL's hook events arrive
// (`_createEventChannel`), what a stream source is (`_assertReadable`), and
// may adjust the final FFL share options (`_completeShareParameters`).
export class FFLClientBase {
  // Public option names that differ from the generated binding's; every other
  // option keeps its name.
  static _BINDING_NAMES = Object.freeze({
    timeoutSeconds: 'timeout',
    resumeUpload: 'resume',
    recipientOTPAPIBase: 'recipientOtpApiBase',
  });

  // Options whose bare flag is requested with true, or with '' as FFL's CLI does.
  static _OPTIONAL_VALUE_NAMES = new Set(['upload', 'qr', 'receipt', 'receiptConfirm']);

  static _noRelease() {
    return Promise.resolve();
  }

  static _toBindingValue(name, value) {
    if (FFLClientBase._OPTIONAL_VALUE_NAMES.has(name) && value === '') {
      return true;
    }

    return value;
  }

  static toBindingParameters(options) {
    return Object.fromEntries(Object.entries(options).map(([name, value]) => [
      FFLClientBase._BINDING_NAMES[name] ?? name,
      FFLClientBase._toBindingValue(name, value),
    ]));
  }

  constructor(binding) {
    this._binding = binding;
  }

  _completeShareParameters(parameters) {
    return parameters;
  }

  async _shareSources(sources, options) {
    const {
      hookURL = null,
      captureHookEvents = true,
      eventHistoryLimit = 1000,
      ...shareOptions
    } = options;

    const eventChannel = captureHookEvents
      ? await this._createEventChannel(hookURL, eventHistoryLimit)
      : null;

    try {
      const session = await this._binding.share(this._completeShareParameters({
        ...FFLClientBase.toBindingParameters(shareOptions),
        paths: sources.paths,
        hook: eventChannel === null ? hookURL : eventChannel.hookTarget,
        disableClipboard: true,
        foreground: true,
      }));

      return new ShareSession(session, eventChannel, [sources.release]);
    } catch (error) {
      await eventChannel?.close();
      await sources.release();
      throw error;
    }
  }

  async version() {
    return this._binding.version({ version: true });
  }

  async share(sources, options = {}) {
    if (sources === null || sources === undefined) {
      throw new TypeError('paths is required');
    }

    return this._shareSources(await this._prepareSources(sources, options), options);
  }

  async shareText(text, options = {}) {
    const { name = 'shared.txt', ...shareOptions } = options;
    return this.shareBytes(new TextEncoder().encode(text), { ...shareOptions, name });
  }

  async shareBytes(data, options = {}) {
    const { name = 'data.bin', ...shareOptions } = options;
    const sources = await this._prepareBytes(data, name);

    return this._shareSources(sources, { ...shareOptions, name });
  }

  async shareStream(readable, options = {}) {
    this._assertReadable(readable);

    return this._shareSources({ paths: '-', release: FFLClientBase._noRelease }, {
      ...options,
      stdin: readable,
      stdinCache: options.stdinCache ?? 'off',
    });
  }

  async raw(arguments_, options = {}) {
    return this._binding.raw(arguments_, options);
  }
}
