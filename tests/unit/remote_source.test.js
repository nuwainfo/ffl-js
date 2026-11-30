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
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { RemoteSource } from '../../examples/browser/remote_source.js';

// Serves playlists and segments from memory, as a CORS media server would.
class PlaylistServer {
  static FILES = new Map([
    ['/clip.mp4', 'whole-file'],
    ['/vod/index.m3u8', [
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:4',
      '#EXTINF:4,', 'a.ts',
      '#EXTINF:4,', 'sub/b.ts',
      '#EXT-X-ENDLIST',
    ].join('\n')],
    ['/vod/a.ts', 'AAA'],
    ['/vod/sub/b.ts', 'BBB'],
    ['/fmp4/index.m3u8', [
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:4',
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXTINF:4,', 'part0.m4s',
      '#EXT-X-ENDLIST',
    ].join('\n')],
    ['/fmp4/init.mp4', 'INIT'],
    ['/fmp4/part0.m4s', 'PART'],
    ['/audio/list.m3u', ['#EXTM3U', '#EXTINF:120,Song', 'one.mp3', 'two.mp3'].join('\n')],
    ['/audio/one.mp3', 'ONE'],
    ['/audio/two.mp3', 'TWO'],
    ['/live/index.m3u8', ['#EXTM3U', '#EXT-X-TARGETDURATION:4', '#EXTINF:4,', 'a.ts'].join('\n')],
    ['/secret/index.m3u8', [
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:4',
      '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
      '#EXTINF:4,', 'a.ts',
      '#EXT-X-ENDLIST',
    ].join('\n')],
  ]);

  static async start() {
    const server = new PlaylistServer();
    await new Promise((resolve) => server._server.listen(0, '127.0.0.1', resolve));
    return server;
  }

  constructor() {
    this._server = createServer((request, response) => {
      const body = PlaylistServer.FILES.get(new URL(request.url, 'http://localhost').pathname);
      response.writeHead(body === undefined ? 404 : 200);
      response.end(body);
    });
  }

  url(path) {
    return `http://127.0.0.1:${this._server.address().port}${path}`;
  }

  close() {
    this._server.close();
  }
}

// What a page does with a pasted URL: open it, then read the stream it shares.
class PastedURL {
  static async share(address, options = {}) {
    const source = await RemoteSource.open(address, options);
    return { ...source, text: await new Response(source.stream).text() };
  }
}

let server;

before(async () => {
  server = await PlaylistServer.start();
});

after(() => {
  server.close();
});


test('a direct media URL streams its body under its own name', async () => {
  const shared = await PastedURL.share(server.url('/clip.mp4'));

  assert.equal(shared.name, 'clip.mp4', 'A direct file keeps its file name');
  assert.equal(shared.segmentCount, null, 'A direct file is not a playlist');
  assert.equal(shared.text, 'whole-file', 'The file body is shared unchanged');
});


test('a VOD playlist joins segments in order, resolving relative paths', async () => {
  const progress = [];
  const shared = await PastedURL.share(server.url('/vod/index.m3u8'), {
    onSegment: (index, total) => progress.push(`${index}/${total}`),
  });

  assert.equal(shared.name, 'index.ts', 'A TS playlist is shared as one .ts file');
  assert.equal(shared.text, 'AAABBB', 'Segments are joined in playlist order');
  assert.deepEqual(progress, ['0/2', '1/2'], 'Each segment reports its progress once');
});


test('an fMP4 playlist starts with its init segment and is named .mp4', async () => {
  const shared = await PastedURL.share(server.url('/fmp4/index.m3u8'));

  assert.equal(shared.name, 'index.mp4', 'An fMP4 playlist is shared as an .mp4 file');
  assert.equal(shared.text, 'INITPART', 'The EXT-X-MAP init segment comes first');
});


test('a plain M3U list joins its files and keeps their extension', async () => {
  const shared = await PastedURL.share(server.url('/audio/list.m3u'));

  assert.equal(shared.name, 'list.mp3', 'The joined file takes the entries\' extension');
  assert.equal(shared.text, 'ONETWO', 'Every listed file is joined in order');
});


test('live and encrypted playlists are rejected before streaming', async () => {
  await assert.rejects(
    RemoteSource.open(server.url('/live/index.m3u8')),
    /Live HLS playlists/,
    'A playlist without EXT-X-ENDLIST has no end to share',
  );
  await assert.rejects(
    RemoteSource.open(server.url('/secret/index.m3u8')),
    /Encrypted HLS/,
    'Encrypted segments cannot be joined into a playable file',
  );
});


test('a missing URL reports the HTTP status', async () => {
  await assert.rejects(
    RemoteSource.open(server.url('/missing.mp4')),
    /HTTP 404/,
    'The page should show why the URL could not be shared',
  );
});
