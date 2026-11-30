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

import { createServer } from 'node:http';
import { debuglog } from 'node:util';

import { FFLEventHub } from '../events.js';

// Receives FFL's hook POSTs on a loopback HTTP server. Diagnostics go to
// NODE_DEBUG=ffl-js.
export class FFLHookEventChannel extends FFLEventHub {
  static HOOK_OK_BODY = '{}';

  static _log = debuglog('ffl-js');

  static async create(forwardURL = null, eventHistoryLimit = 1000) {
    const channel = new FFLHookEventChannel(forwardURL, eventHistoryLimit);
    await channel._listen();
    return channel;
  }

  constructor(forwardURL, eventHistoryLimit) {
    super(forwardURL, eventHistoryLimit, FFLHookEventChannel._log);
    this._server = createServer((request, response) => {
      this._handle(request, response);
    });
  }

  get url() {
    const address = this._server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('FFL hook server is not listening');
    }

    return `http://127.0.0.1:${address.port}`;
  }

  get hookTarget() {
    return this.url;
  }

  async close() {
    if (this._closed) {
      return;
    }

    await super.close();
    await new Promise((resolve, reject) => {
      this._server.close((error) => error === undefined ? resolve() : reject(error));
    });
  }

  _listen() {
    return new Promise((resolve, reject) => {
      this._server.once('error', reject);
      this._server.listen(0, '127.0.0.1', () => {
        this._server.off('error', reject);
        this._server.unref();
        resolve();
      });
    });
  }

  async _handle(request, response) {
    try {
      const chunks = [];
      for await (const chunk of request) {
        chunks.push(chunk);
      }

      const body = Buffer.concat(chunks).toString('utf8');
      const listenerCalls = this._accept(body);

      response.writeHead(200, {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(FFLHookEventChannel.HOOK_OK_BODY),
      });
      response.end(FFLHookEventChannel.HOOK_OK_BODY);

      this._dispatchListeners(listenerCalls);
      this._forward(body);
      return;
    } catch (error) {
      this._recordError(error);
      response.writeHead(500);
    }

    response.end();
  }
}
