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

// The page side of FFL's browser WebRTC sender backend
// (FFL_WEBRTC_SENDER_BACKEND=browser). FFL in the guest connects over vsock
// and drives an RTCPeerConnection here through framed requests: a 4-byte
// big-endian length (kind byte included), a kind byte, then a JSON request
// (kind 1) or a request ID plus one binary DataChannel message (kind 2).
// Every binary request carries exactly one E2EE frame, because the receiver
// decrypts each DataChannel message as one frame.

class BridgeDisconnected extends Error {
  constructor(message) {
    super(message);
    this.name = 'BridgeDisconnected';
  }
}

class BridgeStream {
  static JSON_KIND = 1;

  static BINARY_KIND = 2;

  static MAX_JSON_BYTES = 256 * 1024;

  static MAX_BINARY_BYTES = 512 * 1024 + 8;

  static MAX_PENDING_WRITES = 64;

  constructor(connection) {
    this._reader = connection.readable.getReader();
    this._writer = connection.writable.getWriter();
    this._remaining = new Uint8Array();
    this._encoder = new TextEncoder();
    this._decoder = new TextDecoder('utf-8', { fatal: true });
    this._pendingWrites = 0;
  }

  async _read(size) {
    const bytes = new Uint8Array(size);
    let offset = 0;

    while (offset < size) {
      if (this._remaining.length === 0) {
        const { value, done } = await this._reader.read();
        if (done) {
          throw new BridgeDisconnected('Bridge stream closed');
        }

        this._remaining = value;
      }

      const count = Math.min(size - offset, this._remaining.length);
      bytes.set(this._remaining.subarray(0, count), offset);
      this._remaining = this._remaining.subarray(count);
      offset += count;
    }

    return bytes;
  }

  async next() {
    const header = await this._read(5);
    const length = new DataView(header.buffer).getUint32(0) - 1;
    const kind = header[4];

    if (kind === BridgeStream.JSON_KIND && length > 0 && length <= BridgeStream.MAX_JSON_BYTES) {
      const message = JSON.parse(this._decoder.decode(await this._read(length)));
      if (message.v !== 1 || message.type !== 'req') {
        throw new Error('Invalid RTC request');
      }

      return message;
    }

    if (kind !== BridgeStream.BINARY_KIND || length <= 8 || length > BridgeStream.MAX_BINARY_BYTES) {
      throw new Error('Invalid RTC frame');
    }

    const payload = await this._read(length);
    return {
      id: Number(new DataView(payload.buffer).getBigUint64(0)),
      op: 'binary',
      args: payload.subarray(8),
    };
  }

  async write(message) {
    if (this._pendingWrites >= BridgeStream.MAX_PENDING_WRITES) {
      throw new Error('Bridge write queue full');
    }

    const bytes = this._encoder.encode(JSON.stringify({ v: 1, ...message }));
    if (bytes.length > BridgeStream.MAX_JSON_BYTES) {
      throw new Error('Bridge response too large');
    }

    const frame = new Uint8Array(5 + bytes.length);
    new DataView(frame.buffer).setUint32(0, 1 + bytes.length);
    frame[4] = BridgeStream.JSON_KIND;
    frame.set(bytes, 5);
    this._pendingWrites += 1;

    try {
      await this._writer.write(frame);
    } finally {
      this._pendingWrites -= 1;
    }
  }
}

class BrowserSenderPeer {
  static HANDSHAKE_TIMEOUT_MILLISECONDS = 5000;

  static DRAIN_TIMEOUT_MILLISECONDS = 10000;

  static HIGH_WATER_BYTES = 4 * 1024 * 1024;

  static LOW_WATER_BYTES = 1024 * 1024;

  static PING_BUFFER_LIMIT_BYTES = 5 * 1024 * 1024;

  constructor(connection, token, reportTransport, log) {
    this._connection = connection;
    this._stream = new BridgeStream(connection);
    this._token = token;
    this._reportTransport = reportTransport;
    this._log = log;
    this._lastID = 0;
    this._closed = false;
    this._authenticated = false;
    this._handshakeTimer = null;
    this._peerConnection = null;
    this._channel = null;
  }

  close() {
    if (this._closed) {
      return;
    }

    this._closed = true;
    clearTimeout(this._handshakeTimer);
    this._peerConnection?.close();
    this._connection.reset();
  }

  _event(event, data) {
    if (this._closed) {
      return;
    }

    this._stream.write({ type: 'event', event, data }).catch((error) => {
      this._log(`RTC bridge event ${event} could not reach FFL: ${error.message}`);
      this.close();
    });
  }

  async _reportRoute() {
    const stats = await this._peerConnection.getStats();
    const transport = [...stats.values()].find(
      (item) => item.type === 'transport' && item.selectedCandidatePairId,
    );
    const pair = stats.get(transport?.selectedCandidatePairId);
    const local = stats.get(pair?.localCandidateId)?.candidateType;
    const remote = stats.get(pair?.remoteCandidateId)?.candidateType;

    if (local && remote) {
      this._reportTransport({
        transport: [local, remote].includes('relay') ? 'WebRTC (TURN)' : 'WebRTC (direct)',
        bytesSent: pair.bytesSent ?? 0,
      });
    }

    return {
      local,
      remote,
      bytesSent: pair?.bytesSent,
      bytesReceived: pair?.bytesReceived,
    };
  }

  async _drain(target) {
    const channel = this._channel;
    if (channel.readyState !== 'open') {
      throw new Error('RTC channel closed');
    }

    if (channel.bufferedAmount <= target) {
      return;
    }

    channel.bufferedAmountLowThreshold = target;

    await new Promise((resolve, reject) => {
      let timer = null;
      const finish = (error) => {
        clearTimeout(timer);
        channel.removeEventListener('bufferedamountlow', check);
        channel.removeEventListener('close', closed);
        channel.removeEventListener('error', closed);

        if (error) {
          reject(error);
        } else {
          resolve();
        }
      };
      const check = () => {
        if (channel.bufferedAmount <= target) {
          finish();
        }
      };
      const closed = () => finish(new Error('RTC channel closed'));

      timer = setTimeout(
        () => finish(new Error('RTC buffer stalled')),
        BrowserSenderPeer.DRAIN_TIMEOUT_MILLISECONDS,
      );
      channel.addEventListener('bufferedamountlow', check);
      channel.addEventListener('close', closed);
      channel.addEventListener('error', closed);
      check();
    });
  }

  async _send(payload) {
    if (this._channel.readyState !== 'open') {
      throw new Error('RTC channel closed');
    }

    const length = typeof payload === 'string'
      ? new TextEncoder().encode(payload).length
      : payload.byteLength;
    const maximum = this._peerConnection.sctp?.maxMessageSize;
    if (!maximum || length > maximum) {
      throw new Error('RTC message exceeds negotiated limit');
    }

    if (this._channel.bufferedAmount + length > BrowserSenderPeer.HIGH_WATER_BYTES) {
      await this._drain(BrowserSenderPeer.LOW_WATER_BYTES);
    }

    this._channel.send(payload);
  }

  _openChannel(args) {
    if (this._channel || args.label !== 'filetransfer' || args.ordered !== true) {
      throw new Error('Invalid channel');
    }

    this._channel = this._peerConnection.createDataChannel('filetransfer', { ordered: true });
    this._channel.onopen = () => {
      this._event('dc.open', {});
      this._reportRoute().catch((error) => {
        this._log(`Reading the WebRTC route failed: ${error.message}`);
        this._reportTransport({ transport: 'WebRTC', bytesSent: 0 });
      });
    };
    this._channel.onclose = () => this._event('dc.close', {});
    this._channel.onerror = () => this.close();
    this._channel.onmessage = ({ data }) => {
      if (typeof data !== 'string' || data.length > 1024) {
        this.close();
        return;
      }

      if (data === 'PING') {
        if (this._channel.bufferedAmount > BrowserSenderPeer.PING_BUFFER_LIMIT_BYTES) {
          this.close();
          return;
        }

        this._channel.send('PONG');
      }

      this._event('dc.message', data);
    };
  }

  async _dispatch(op, args) {
    switch (op) {
      case 'hello':
        if (this._lastID !== 1 || args.token !== this._token || !args.peerId) {
          throw new Error('Invalid handshake');
        }

        clearTimeout(this._handshakeTimer);
        this._authenticated = true;
        return { protocol: 1 };
      case 'pc.create':
        if (this._peerConnection) {
          throw new Error('Duplicate peer');
        }

        this._peerConnection = new RTCPeerConnection({ iceServers: args.iceServers });
        this._peerConnection.onicecandidate = ({ candidate }) => {
          this._event('icecandidate', candidate?.toJSON() ?? null);
        };
        this._peerConnection.onconnectionstatechange = () => {
          this._event('connectionstatechange', this._peerConnection.connectionState);
        };
        return {};
      case 'dc.create':
        this._openChannel(args);
        return {};
      case 'pc.offer':
        await this._peerConnection.setLocalDescription(await this._peerConnection.createOffer());
        return this._peerConnection.localDescription.toJSON();
      case 'pc.answer':
        if (args.type !== 'answer') {
          throw new Error('Expected answer');
        }

        await this._peerConnection.setRemoteDescription(args);
        return {};
      case 'pc.candidate':
        await this._peerConnection.addIceCandidate(args);
        return {};
      case 'dc.text':
        if (typeof args.text !== 'string') {
          throw new Error('Expected text');
        }

        await this._send(args.text);
        return {};
      case 'binary':
        if (!(args instanceof Uint8Array)) {
          throw new Error('Expected bytes');
        }

        await this._send(args);
        return {};
      case 'dc.drain':
        await this._drain(0);
        await this._reportRoute();
        return {};
      case 'pc.stats':
        return this._reportRoute();
      default:
        throw new Error('Unknown RTC operation');
    }
  }

  async run() {
    this._handshakeTimer = setTimeout(
      () => this.close(),
      BrowserSenderPeer.HANDSHAKE_TIMEOUT_MILLISECONDS,
    );

    try {
      while (!this._closed) {
        const { id, op, args } = await this._stream.next();
        if (!Number.isSafeInteger(id) || id !== this._lastID + 1) {
          throw new Error('Invalid request ID');
        }

        this._lastID = id;

        try {
          if (!this._authenticated && op !== 'hello') {
            throw new Error('Handshake required');
          }

          const result = await this._dispatch(op, args);
          await this._stream.write({ type: 'res', id, ok: true, result });
        } catch (error) {
          await this._stream.write({
            type: 'res',
            id,
            ok: false,
            error: { code: 'RTC_REQUEST_FAILED' },
          });
          throw error;
        }
      }
    } finally {
      this.close();
    }
  }
}

// Listens on the vsock port FFL's browser backend connects to. The token is
// handed to FFL through FFL_RTC_BRIDGE_TOKEN, so only that FFL may drive the
// page's peer connections.
export class BrowserSenderBridge {
  static VSOCK_PORT = 17461;

  static MAX_PEERS = 4;

  constructor(vm, { onTransport, onLog }) {
    this.token = Array.from(
      crypto.getRandomValues(new Uint8Array(32)),
      (value) => value.toString(16).padStart(2, '0'),
    ).join('');
    this._peers = new Set();
    this._listener = vm.vsock.listen(BrowserSenderBridge.VSOCK_PORT, (connection) => {
      this._accept(connection, onTransport, onLog);
    });
  }

  _accept(connection, onTransport, onLog) {
    if (this._peers.size >= BrowserSenderBridge.MAX_PEERS) {
      connection.reset();
      return;
    }

    const peer = new BrowserSenderPeer(connection, this.token, onTransport, onLog);
    this._peers.add(peer);
    peer.run().catch((error) => {
      onLog(`RTC bridge connection ended: ${error.message}`);
    }).finally(() => this._peers.delete(peer));
  }

  close() {
    this._listener.close();

    for (const peer of this._peers) {
      peer.close();
    }
  }
}
