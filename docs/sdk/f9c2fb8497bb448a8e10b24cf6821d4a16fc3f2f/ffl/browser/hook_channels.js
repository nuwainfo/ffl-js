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

import { FFLEventHub } from '../events.js';

// FFL appends one JSON hook payload per line when --hook is a file path. The
// page cannot accept HTTP from the guest, so the guest file is read as it
// grows.
export class GuestHookEventChannel extends FFLEventHub {
  static POLL_INTERVAL_MILLISECONDS = 500;

  static async create(host, forwardURL, eventHistoryLimit, log) {
    const directory = await host.createRuntimeDirectory();
    const channel = new GuestHookEventChannel(
      host,
      directory,
      forwardURL,
      eventHistoryLimit,
      log,
    );
    channel._start();
    return channel;
  }

  constructor(host, directory, forwardURL, eventHistoryLimit, log) {
    super(forwardURL, eventHistoryLimit, log);
    this._host = host;
    this._directory = directory;
    this._path = host.joinPath(directory, 'events.jsonl');
    this._decoder = new TextDecoder();
    this._offset = 0;
    this._pending = '';
    this._polling = null;
    this._stopping = false;
  }

  get hookTarget() {
    return this._path;
  }

  _acceptLines(text) {
    const lines = (this._pending + text).split('\n');
    this._pending = lines.pop();

    for (const line of lines) {
      if (line.trim() === '') {
        continue;
      }

      try {
        this._dispatchListeners(this._accept(line));
        this._forward(line);
      } catch (error) {
        this._recordError(error);
      }
    }
  }

  async _readAvailable() {
    const chunk = await this._host.readFileFrom(this._path, this._offset);
    if (chunk === null || chunk.bytes.length === 0) {
      return;
    }

    this._offset += chunk.bytes.length;
    this._acceptLines(this._decoder.decode(chunk.bytes, { stream: true }));
  }

  async _poll() {
    try {
      while (!this._stopping) {
        await this._readAvailable();
        await new Promise((resolve) => {
          setTimeout(resolve, GuestHookEventChannel.POLL_INTERVAL_MILLISECONDS);
        });
      }
    } catch (error) {
      this._recordError(error);
    }
  }

  _start() {
    this._polling = this._poll();
  }

  // Called once FFL exited: take the events it wrote last, then free the file.
  async close() {
    if (this._stopping) {
      return;
    }

    this._stopping = true;
    await this._polling;

    try {
      await this._readAvailable();
      this._acceptLines('\n');
    } finally {
      await this._host.removeDirectory(this._directory);
      await super.close();
    }
  }
}
