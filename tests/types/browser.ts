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

import {
  BrowserAssets,
  createFFL,
  type BrowserFFLClient,
  type ShareSession,
} from '@nuwainfo/ffl-js/browser';

async function useBrowserFFL(file: File, directory: FileSystemDirectoryHandle): Promise<void> {
  const client: BrowserFFLClient = await createFFL({
    ffl: { url: BrowserAssets.DEFAULTS.ffl.url, sha256: BrowserAssets.DEFAULTS.ffl.sha256 },
    tunnels: ['33.fastfilelink.com', { domain: '81.fastfilelink.com', wisp: 'wss://wisp.81.fastfilelink.com/' }],
    configuration: { 'brand.json': { title: 'Studio' }, 'ice.json': { ice_servers: [{ urls: 'stun:stun.cloudflare.com:3478' }] } },
  });
  const domain: string | undefined = client.relay?.domain;
  void domain;

  const fromFile: ShareSession = await client.share(file, { e2ee: true });
  const fromDirectory = await client.share(directory);
  const stdout: ReadableStream<Uint8Array> = fromDirectory.stdout;
  void stdout;

  const removeListener = client.onTransport(({ transport }) => {
    const route: string = transport;
    void route;
  });
  removeListener();

  // @ts-expect-error A Node.js path is not a browser share source.
  await client.share('/home/user/file.txt');

  console.log(fromFile.link);
  await client.close();
}

void useBrowserFFL;
