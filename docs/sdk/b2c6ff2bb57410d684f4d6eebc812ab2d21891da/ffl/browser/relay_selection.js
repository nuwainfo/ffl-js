// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2025-2026 FastFileLink contributors

// A relay is a pair: its Wisp endpoint and the Bore domain used inside the VM.
export class RelayNode {
  static _DOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+fastfilelink\.com$/i;

  static validateDomain(domain) {
    if (typeof domain !== 'string' || !this._DOMAIN_PATTERN.test(domain)) {
      throw new TypeError('A Bore domain must be a subdomain of fastfilelink.com');
    }

    return domain.toLowerCase();
  }

  static validateWispURL(value) {
    const url = new URL(value);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

    if (url.protocol !== 'wss:' && !(loopback && url.protocol === 'ws:')) {
      throw new TypeError('Wisp requires wss:// (ws:// is allowed on loopback)');
    }
    if (url.username || url.password || url.hash || !url.pathname.endsWith('/')) {
      throw new TypeError('Wisp URLs must end in / and have no credentials or fragment');
    }

    return url.href;
  }

  static from(candidate) {
    const { domain, wisp } = typeof candidate === 'string' ? { domain: candidate } : candidate;
    const name = this.validateDomain(domain);
    const endpoint = this.validateWispURL(wisp ?? `wss://wisp.${name}/`);
    const inferredDomain = this.inferDomain(endpoint);
    if (inferredDomain !== null && inferredDomain !== name) {
      throw new TypeError(`Wisp endpoint does not match Bore domain ${name}`);
    }

    return Object.freeze({ domain: name, wisp: endpoint });
  }

  static inferDomain(wisp) {
    const { hostname } = new URL(wisp);
    const domain = hostname.startsWith('wisp.') ? hostname.slice(5) : '';

    return this._DOMAIN_PATTERN.test(domain) ? domain : null;
  }
}

// Discovery and explicit configuration produce the same candidate model.
class RelayDirectory {
  static DEFAULT_API = 'https://fastfilelink.com/api/tunnels';
  static TIMEOUT_MS = 10000;

  static async discover(api, signal) {
    const timeout = AbortSignal.timeout(this.TIMEOUT_MS);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const response = await fetch(api, { credentials: 'omit', cache: 'no-store', signal: requestSignal });
    if (!response.ok) {
      throw new Error(`Tunnel discovery failed: HTTP ${response.status}`);
    }

    const payload = await response.json();
    const entries = Array.isArray(payload) ? payload : payload?.tunnels;
    if (!Array.isArray(entries)) {
      throw new TypeError('Tunnel discovery must return a tunnel list');
    }

    // Tunnel type is a wire-format value. Web relays cannot provide this Bore pairing.
    return entries.filter((entry) => entry?.type === 'bore');
  }
}

class WispProbe {
  static TIMEOUT_MS = 5000;
  static CONTINUE_PACKET = 3;

  static _isReady(data) {
    if (!(data instanceof ArrayBuffer) || data.byteLength !== 9) {
      return false;
    }

    const packet = new DataView(data);
    return packet.getUint8(0) === this.CONTINUE_PACKET
      && packet.getUint32(1, true) === 0
      && packet.getUint32(5, true) > 0;
  }

  static run(node, signal) {
    signal.throwIfAborted();

    const started = performance.now();
    const timeout = AbortSignal.timeout(this.TIMEOUT_MS);
    const probeSignal = AbortSignal.any([signal, timeout]);

    return new Promise((resolve, reject) => {
      const socket = new WebSocket(node.wisp);
      socket.binaryType = 'arraybuffer';

      const finish = (error) => {
        probeSignal.removeEventListener('abort', onAbort);
        socket.onmessage = null;
        socket.onclose = null;
        socket.onerror = null;
        socket.close();

        if (error) {
          reject(error);
        } else {
          resolve(Object.freeze({ ...node, latencyMs: performance.now() - started }));
        }
      };
      const onAbort = () => finish(probeSignal.reason);

      socket.onmessage = ({ data }) => {
        finish(this._isReady(data) ? null : new Error('Invalid Wisp v1 CONTINUE handshake'));
      };
      socket.onerror = () => finish(new Error('Wisp WebSocket connection failed'));
      socket.onclose = () => finish(new Error('Wisp closed before its handshake'));
      probeSignal.addEventListener('abort', onAbort, { once: true });
    });
  }
}

export class RelaySelection {
  static DEFAULT_API = RelayDirectory.DEFAULT_API;

  static async _race(candidates, signal, onLog) {
    const nodes = candidates.map((candidate) => RelayNode.from(candidate));
    if (nodes.length === 0) {
      throw new Error('No Bore/Wisp candidates are available');
    }

    const controller = new AbortController();
    const raceSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    raceSignal.throwIfAborted();

    try {
      const selected = await Promise.any(nodes.map(async (node) => {
        try {
          return await WispProbe.run(node, raceSignal);
        } catch (error) {
          if (!raceSignal.aborted) {
            onLog(`Wisp probe failed for ${node.domain}: ${error.message}`);
          }
          throw error;
        }
      }));

      raceSignal.throwIfAborted();
      onLog(`Selected Bore ${selected.domain} (${Math.round(selected.latencyMs)} ms Wisp handshake)`);
      return { wisp: selected.wisp, relay: selected };
    } catch (error) {
      raceSignal.throwIfAborted();
      throw new Error('No Bore/Wisp candidate completed a Wisp v1 handshake', { cause: error });
    } finally {
      controller.abort();
    }
  }

  static async resolve({ tunnels, tunnelsAPI, wisp, tunnel, signal = null, onLog = () => {} }) {
    signal?.throwIfAborted();

    if ((tunnels !== undefined && tunnelsAPI !== undefined)
        || (wisp !== undefined && (tunnels !== undefined || tunnelsAPI !== undefined))
        || (tunnel !== undefined && wisp === undefined)) {
      throw new TypeError('Choose tunnel discovery, a tunnel list, or an explicit Wisp endpoint');
    }

    if (wisp !== undefined) {
      const endpoints = (Array.isArray(wisp) ? wisp : [wisp]).map((url) => RelayNode.validateWispURL(url));
      if (endpoints.length === 0 || (tunnel !== undefined && endpoints.length !== 1)) {
        throw new TypeError('A fixed Bore domain requires exactly one Wisp endpoint');
      }

      const inferredDomains = endpoints.map((endpoint) => RelayNode.inferDomain(endpoint));
      if (endpoints.length > 1 && inferredDomains.some((domain) => domain !== null)) {
        throw new TypeError('Use a tunnel candidate list to race paired Bore/Wisp endpoints');
      }

      const domain = tunnel ?? inferredDomains[0];
      if (domain !== null) {
        return this._race([{ domain, wisp: endpoints[0] }], signal, onLog);
      }

      // Explicit general-purpose Wisp is also used by the development examples/tests.
      return { wisp: Array.isArray(wisp) ? endpoints : endpoints[0], relay: null };
    }

    const candidates = tunnels !== undefined
      ? tunnels
      : await RelayDirectory.discover(tunnelsAPI ?? this.DEFAULT_API, signal);
    if (!Array.isArray(candidates)) {
      throw new TypeError('tunnels must be an array');
    }

    return this._race(candidates, signal, onLog);
  }
}
