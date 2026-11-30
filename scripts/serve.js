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

import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Serves the repository on loopback with the cross-origin isolation headers
// the unkernel SDK expects.
export class RepositoryServer {
  static ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

  static CONTENT_TYPES = new Map([
    ['.html', 'text/html; charset=utf-8'],
    ['.js', 'text/javascript; charset=utf-8'],
    ['.mjs', 'text/javascript; charset=utf-8'],
    ['.wasm', 'application/wasm'],
    ['.json', 'application/json'],
    ['.m3u8', 'application/vnd.apple.mpegurl'],
    ['.m3u', 'audio/x-mpegurl'],
    ['.ts', 'video/mp2t'],
  ]);

  static _filePath(url) {
    const pathname = decodeURIComponent(new URL(url, 'http://localhost').pathname);
    const indexed = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
    return normalize(join(RepositoryServer.ROOT, indexed));
  }

  static async start(port = 0) {
    const server = new RepositoryServer();
    await new Promise((resolveListen) => {
      server._server.listen(port, '127.0.0.1', resolveListen);
    });
    return server;
  }

  constructor() {
    this._server = createServer((request, response) => {
      this._handle(request, response);
    });
  }

  get origin() {
    return `http://localhost:${this._server.address().port}`;
  }

  async _handle(request, response) {
    const path = RepositoryServer._filePath(request.url);
    if (!path.startsWith(RepositoryServer.ROOT + sep)) {
      response.writeHead(403);
      response.end();
      return;
    }

    let body;

    try {
      body = await readFile(path);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.error(`Could not serve ${request.url}: ${error.message}`);
      }

      response.writeHead(error.code === 'ENOENT' ? 404 : 500);
      response.end();
      return;
    }

    response.writeHead(200, {
      'content-type': RepositoryServer.CONTENT_TYPES.get(extname(path)) ?? 'application/octet-stream',
      'content-length': body.length,
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
      'cross-origin-resource-policy': 'same-origin',
    });
    response.end(body);
  }

  close() {
    return new Promise((resolveClose) => {
      this._server.close(resolveClose);
      this._server.closeAllConnections();
    });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await RepositoryServer.start(Number(process.argv[2] ?? 8080));
  console.log(`Open ${server.origin}/examples/browser/ in Chrome or Edge`);
  console.log(`Streaming example: ${server.origin}/examples/browser/streaming.html`);
}
