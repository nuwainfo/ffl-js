// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2025-2026 FastFileLink contributors

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

// Real HTTP and WebSocket connections with controlled handshake delays.
export class RelayFixture {
  static SLOW = '33.fastfilelink.com';
  static FAST = '81.fastfilelink.com';
  static INVALID = '82.fastfilelink.com';
  static WEB = '1.10.fastfilelink.com';
  static _WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

  static async start() {
    const fixture = new this();
    await new Promise((resolve) => fixture._server.listen(0, '127.0.0.1', resolve));
    return fixture;
  }

  constructor() {
    this.requests = [];
    this._sockets = new Set();
    this._server = createServer((request, response) => this._respond(request, response));
    this._server.on('upgrade', (request, socket) => this._upgrade(request, socket));
  }

  get origin() {
    return `http://127.0.0.1:${this._server.address().port}`;
  }

  get api() {
    return `${this.origin}/api/tunnels`;
  }

  get candidates() {
    return [
      this._candidate(RelayFixture.SLOW, '/slow/'),
      this._candidate(RelayFixture.INVALID, '/invalid/'),
      this._candidate(RelayFixture.FAST, '/fast/'),
    ];
  }

  _candidate(domain, path) {
    return { domain, wisp: `${this.origin.replace('http:', 'ws:')}${path}` };
  }

  _respond(request, response) {
    this.requests.push(request.url);
    if (request.url !== '/api/tunnels') {
      response.writeHead(404).end();
      return;
    }

    response.writeHead(200, {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'cross-origin-resource-policy': 'cross-origin',
    });
    response.end(JSON.stringify([
      ...this.candidates.map((candidate) => ({ ...candidate, type: 'bore' })),
      { ...this._candidate(RelayFixture.WEB, '/web/'), type: 'web' },
    ]));
  }

  _upgrade(request, socket) {
    this.requests.push(request.url);
    this._sockets.add(socket);
    const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + RelayFixture._WS_GUID).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);

    const frame = Buffer.from([0x82, 9, 3, 0, 0, 0, 0, 128, 0, 0, 0]);
    if (request.url === '/invalid/') {
      frame[3] = 1;
    }

    const delays = { '/slow/': 1000, '/fast/': 100, '/invalid/': 10, '/web/': 0 };
    const timer = setTimeout(() => socket.write(frame), delays[request.url] ?? 1000);

    socket.on('data', () => socket.end());
    socket.on('error', (error) => console.debug(`Fixture socket: ${error.message}`));
    socket.on('close', () => {
      clearTimeout(timer);
      this._sockets.delete(socket);
    });
  }

  async close() {
    for (const socket of this._sockets) {
      socket.destroy();
    }

    await new Promise((resolve) => this._server.close(resolve));
  }
}
