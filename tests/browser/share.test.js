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
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import * as ffl from '../../src/ffl/index.js';
import { BrowserShareFlow, HeadlessBrowser } from './harness.js';

const BROWSER = HeadlessBrowser.executable();
const OPTIONS = {
  skip: BROWSER === null && 'set FFL_TEST_BROWSER to a Chrome or Edge executable',
  timeout: 900000,
};

function uniqueText() {
  return `ffl-js browser sender ${'\u{1F680}'} ${Date.now()}`;
}


test('a page shares text over its own WebRTC and Node FFL downloads it', OPTIONS, async () => {
  const text = uniqueText();
  const { transferMode, transports } = await BrowserShareFlow.run(
    BROWSER,
    () => `shareText(${JSON.stringify(text)}, 'browser.txt')`,
    Buffer.from(text),
  );

  assert.equal(
    transferMode,
    ffl.TransferMode.WEBRTC_P2P,
    'The receiver should report a WebRTC transfer, not the HTTP relay',
  );
  assert.match(transports.join(), /^WebRTC/, "The page's RTCPeerConnection should carry the bytes");
});


test('a page shares text through the HTTP relay when WebRTC is turned off', OPTIONS, async () => {
  const text = uniqueText();
  const { transferMode, transports } = await BrowserShareFlow.run(
    BROWSER,
    () => `shareText(${JSON.stringify(text)}, 'browser.txt', { forceRelay: true })`,
    Buffer.from(text),
  );

  assert.notEqual(
    transferMode,
    ffl.TransferMode.WEBRTC_P2P,
    'forceRelay should send through the HTTP relay',
  );
  assert.deepEqual(transports, [], 'No WebRTC route should be opened when relaying');
});


test('a page streams an HLS playlist into FFL as one joined file', OPTIONS, async () => {
  const fixtures = new URL('../fixtures/hls/', import.meta.url);
  const segments = await Promise.all(
    ['high_0.ts', 'high_1.ts', 'high_2.ts'].map((name) => readFile(new URL(name, fixtures))),
  );
  const { started } = await BrowserShareFlow.run(
    BROWSER,
    (origin) => `shareRemote('${origin}/tests/fixtures/hls/master.m3u8')`,
    Buffer.concat(segments),
  );

  assert.equal(started.name, 'master.ts', 'The share should be named after the playlist');
  assert.equal(
    started.segmentCount,
    3,
    "The master playlist's higher-bandwidth variant should be streamed",
  );
});
