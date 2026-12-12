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

import { createBinding } from '../_operations.js';
import { FFLClientBase } from '../base.js';
import { FFLGuest } from './guest.js';
import { GuestHookEventChannel } from './hook_channels.js';

// FFL in the browser: ffl.com runs in an unkernel Linux guest (FFLGuest),
// reads the caller's data through read-only mounts, and sends over the page's
// WebRTC.
export class BrowserFFLClient extends FFLClientBase {
  // Takes the FFLGuest.boot() options.
  static async create(options = {}) {
    return new BrowserFFLClient(await FFLGuest.boot(options));
  }

  constructor(guest) {
    super(createBinding(guest.host));
    this._guest = guest;
  }

  get vm() {
    return this._guest.vm;
  }

  get relay() {
    return this._guest.relay;
  }

  get connectionState() {
    return this._guest.connectionState;
  }

  onConnectionState(listener) {
    return this._guest.onConnectionState(listener);
  }

  _createEventChannel(forwardURL, eventHistoryLimit) {
    return GuestHookEventChannel.create(
      this._guest.host,
      forwardURL,
      eventHistoryLimit,
      this._guest.log,
    );
  }

  _prepareSources(sources, options) {
    return this._guest.mountSources(sources, options.name ?? null);
  }

  _prepareBytes(data, name) {
    return this._guest.mountSources(new File([data], name), name);
  }

  _assertReadable(readable) {
    if (!(readable instanceof ReadableStream)) {
      throw new TypeError('readable must be a ReadableStream');
    }
  }

  // The guest is new on every page load, so no tunnel preference is stored.
  _completeShareParameters(parameters) {
    const preferredTunnel = parameters.preferredTunnel ?? 'default';
    if (this.relay !== null && preferredTunnel !== 'default') {
      throw new Error('A paired Bore/Wisp session requires the default tunnel preference');
    }

    return { ...parameters, preferredTunnel };
  }

  // `listener` receives { transport, bytesSent } once a WebRTC route is chosen:
  // 'WebRTC (direct)' or 'WebRTC (TURN)'. Returns a function that removes it.
  onTransport(listener) {
    return this._guest.onTransport(listener);
  }

  async close() {
    await this._guest.stop();
  }
}

export function createFFL(options = {}) {
  return BrowserFFLClient.create(options);
}

export { BrowserAssets } from './assets.js';
export { GuestFsError, SourceTreeFs } from './filesystem.js';
export { FFLGuest } from './guest.js';
export { FFLEventHub, FFLHookEvent } from '../events.js';
export { ShareSession } from '../models.js';
export { APEProcessError, APETimeoutError } from '../_runtime.js';
