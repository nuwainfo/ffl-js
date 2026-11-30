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
import test from 'node:test';

import { FFLHookEventChannel } from '../../src/ffl/node/hook_channels.js';

const FFL_EVENTS = [
  ['/hook/server/endpoints/register', null],
  ['/download/complete', null],
  ['/webrtc/transfer/complete', null],
  ['/p2p/transfer/complete', null],
  ['/hook/transfer/complete', null],
  ['/transfer/complete', 'completed'],
  ['/share/available', 'ready'],
  ['/transfer/create', 'started'],
  ['/transfer/progress', 'progress'],
  ['/download/progress', null],
  ['/transfer/fail', 'failed'],
];

test('integrated FFL events map once and the hook answers 200', async () => {
  const channel = await FFLHookEventChannel.create();
  try {
    for (const [name] of FFL_EVENTS) {
      const response = await fetch(channel.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ event: name, data: { index: 1 } }),
      });
      assert.equal(response.status, 200);
      assert.equal(await response.text(), '{}');
    }

    assert.deepEqual(
      channel.history.map((event) => [event.name, event.semanticName]),
      FFL_EVENTS,
    );

    const completed = [];
    channel.onSemantic('completed', (event) => completed.push(event.name));
    assert.deepEqual(completed, ['/transfer/complete']);
  } finally {
    await channel.close();
  }
});
