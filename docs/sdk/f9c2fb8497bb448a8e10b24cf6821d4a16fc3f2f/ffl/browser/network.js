// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2025-2026 FastFileLink contributors

// Adapter for the pinned unkernel backend's connection lifecycle diagnostics.
// The backend owns socket reconnects; a new handshake does not restore old TCP
// streams or prove that FFL has regained its published share.
export class GuestNetwork {
  constructor(sdk, endpoints, log) {
    this._state = 'connecting';
    this._listeners = new Set();
    this._log = log;
    this.backend = sdk.wispBackend(endpoints, { log: (message) => this._receive(message) });
  }

  get state() {
    return this._state;
  }

  _notify(listener) {
    try {
      listener(this._state);
    } catch (error) {
      this._log('Connection state listener failed: ' + error.message);
    }
  }

  _setState(state) {
    if (this._state === state) {
      return;
    }

    this._state = state;
    for (const listener of this._listeners) {
      this._notify(listener);
    }
  }

  _receive(message) {
    this._log(message);
    if (message.startsWith('[net] wisp connected:')) {
      this._setState('connected');
    } else if (message === '[net] wisp connection closed' || message.endsWith('unavailable; guest network offline')) {
      this._setState('disconnected');
    }
  }

  subscribe(listener) {
    this._listeners.add(listener);
    this._notify(listener);
    return () => this._listeners.delete(listener);
  }
}
