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

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

import * as ffl from '../../src/ffl/index.js';
import { withTestDirectory } from './helpers.js';


test('share and download write their logs to the requested log files', async () => {
  await withTestDirectory(async (directory) => {
    const source = join(directory, 'log-source.txt');
    const received = join(directory, 'log-received.txt');
    const shareLog = join(directory, 'share.log');
    const downloadLog = join(directory, 'download.log');

    await writeFile(source, 'ffl-js log file payload');

    const session = await ffl.share(source, {
      maxDownloads: 1,
      timeoutSeconds: 90,
      logLevel: 'DEBUG',
      logFile: shareLog,
    });

    try {
      const result = await ffl.download(session.link, {
        outputPath: received,
        logLevel: 'DEBUG',
        logFile: downloadLog,
      });

      assert.equal(result.returnCode, 0, 'The download should succeed while logging to a file');
      assert.doesNotMatch(result.stdout, /\[DEBUG\]/, 'DEBUG logs should go to the file, not stdout');
    } finally {
      await session.close();
    }

    assert.equal(
      await readFile(received, 'utf8'),
      'ffl-js log file payload',
      'The shared file should arrive unchanged',
    );

    assert.match(await readFile(shareLog, 'utf8'), /\[DEBUG\]/, 'The share should log to its logFile');
    assert.match(
      await readFile(downloadLog, 'utf8'),
      /\[DEBUG\]/,
      'The download should log to its logFile',
    );
  });
});
