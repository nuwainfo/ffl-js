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

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

import * as generated from './_generated.js';
import { FFLClientBase } from './base.js';
import { DownloadSession } from './models.js';
import { FFLHookEventChannel } from './node/hook_channels.js';
import { FFLResultParser } from './parsing.js';

export class FFLClient extends FFLClientBase {
  // Aborting the signal stops the download; the listener goes once FFL exits.
  static async _bindAbortSignal(session, processSession, signal) {
    if (signal === null) {
      return;
    }

    if (signal.aborted) {
      await session.abort();
      return;
    }

    const onAbort = () => {
      void session.abort();
    };

    signal.addEventListener('abort', onAbort, { once: true });
    processSession.onExit(() => {
      signal.removeEventListener('abort', onAbort);
    });
  }

  constructor(binding = generated) {
    super(binding);
  }

  _createEventChannel(forwardURL, eventHistoryLimit) {
    return FFLHookEventChannel.create(forwardURL, eventHistoryLimit);
  }

  async _prepareSources(paths) {
    return { paths, release: FFLClientBase._noRelease };
  }

  async _prepareBytes(data, name) {
    const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ffl-js-'));
    const release = () => rm(temporaryDirectory, { recursive: true, force: true });
    const temporaryPath = join(temporaryDirectory, `source${extname(name)}`);

    try {
      await writeFile(temporaryPath, data);
    } catch (error) {
      await release();
      throw error;
    }

    return { paths: temporaryPath, release };
  }

  _assertReadable(readable) {
    if (readable === null || typeof readable?.pipe !== 'function') {
      throw new TypeError('readable must be a Node.js Readable stream');
    }
  }

  async _startDownload(url, options, streamOutput = false) {
    const { signal = null, hookURL = null, ...downloadOptions } = options;
    if (signal?.aborted) {
      throw DownloadSession.abortError();
    }

    const outputPath = downloadOptions.outputPath ?? null;
    const cwd = process.cwd();

    const processSession = await this._binding.download({
      ...FFLClientBase.toBindingParameters(downloadOptions),
      url,
      hook: hookURL,
      stdout: streamOutput,
      _apebindCaptureStdout: !streamOutput,
    });
    const session = new DownloadSession(
      processSession,
      (processResult) => FFLResultParser.parseDownload(processResult, outputPath, cwd),
    );

    await FFLClient._bindAbortSignal(session, processSession, signal);
    return session;
  }

  async startDownload(url, options = {}) {
    return this._startDownload(url, options);
  }

  async download(url, options = {}) {
    const session = await this.startDownload(url, options);
    return session.done;
  }

  async downloadStream(url, options = {}) {
    return this._startDownload(url, { ...options, outputPath: null }, true);
  }

  async keygen(name = null, options = {}) {
    const cwd = process.cwd();
    const processResult = await this._binding.keygen({
      ...FFLClientBase.toBindingParameters(options),
      name,
    });

    return FFLResultParser.parseKeygen(processResult, cwd);
  }
}
