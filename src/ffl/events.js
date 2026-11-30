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

// FFL posts one integrated /transfer/* event for every HTTP, WebRTC, and
// direct P2P transfer. Semantic listeners bind to those names, plus
// /share/available. Transport-specific events stay on the raw channel, so one
// transfer notifies each semantic listener once.
const SEMANTIC_EVENT_NAMES = new Map([
  ['/share/available', 'ready'],
  ['/transfer/create', 'started'],
  ['/transfer/progress', 'progress'],
  ['/transfer/complete', 'completed'],
  ['/transfer/fail', 'failed'],
]);

export class FFLHookEvent {
  constructor(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new TypeError('FFL hook payload must be a JSON object');
    }

    if (typeof raw.event !== 'string' || raw.event.length === 0) {
      throw new TypeError('FFL hook payload must include an event name');
    }

    if (raw.data !== undefined && (
      raw.data === null || typeof raw.data !== 'object' || Array.isArray(raw.data)
    )) {
      throw new TypeError('FFL hook payload data must be an object');
    }

    this.name = raw.event;
    this.semanticName = SEMANTIC_EVENT_NAMES.get(raw.event) ?? null;
    this.timestamp = typeof raw.timestamp === 'string' ? raw.timestamp : null;
    this.data = raw.data ?? {};
    this.raw = raw;
    Object.freeze(this);
  }
}

// Keeps FFL hook events, replays them to late listeners and iterators, and
// forwards each payload to an optional caller webhook. Subclasses own how the
// payloads arrive from FFL and expose the `--hook` value as `hookTarget`.
// `log(message)` receives diagnostics that must not fail the transfer.
export class FFLEventHub {
  constructor(forwardURL, eventHistoryLimit, log) {
    if (!Number.isSafeInteger(eventHistoryLimit) || eventHistoryLimit < 1) {
      throw new TypeError('eventHistoryLimit must be a positive integer');
    }

    this._forwardURL = forwardURL;
    this._log = log;
    this._eventHistoryLimit = eventHistoryLimit;
    this._history = [];
    this._listeners = new Map();
    this._semanticListeners = new Map();
    this._iterators = new Set();
    this._closed = false;
    this._error = null;
  }

  get hookTarget() {
    throw new Error(`${this.constructor.name} must define hookTarget`);
  }

  get history() {
    return this._history.map(({ event }) => event);
  }

  on(name, listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('FFL event listener must be a function');
    }

    const listeners = this._listeners.get(name) ?? [];
    listeners.push(listener);
    this._listeners.set(name, listeners);

    for (const { event } of this._history) {
      if (event.name === name) {
        this._callListener(listener, event);
      }
    }

    this.raiseIfError();
  }

  onSemantic(name, listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('FFL event listener must be a function');
    }

    const listeners = this._semanticListeners.get(name) ?? [];
    listeners.push(listener);
    this._semanticListeners.set(name, listeners);

    for (const { event } of this._history) {
      if (event.semanticName === name) {
        this._callListener(listener, event);
      }
    }

    this.raiseIfError();
  }

  async *events() {
    const iterator = {
      events: this._history.map(({ event }) => event),
      notify: null,
    };
    this._iterators.add(iterator);

    try {
      while (true) {
        const event = iterator.events.shift();
        if (event !== undefined) {
          yield event;
          continue;
        }

        if (this._closed) {
          return;
        }

        await new Promise((resolve) => {
          iterator.notify = resolve;
        });
        iterator.notify = null;
      }
    } finally {
      this._iterators.delete(iterator);
    }
  }

  raiseIfError() {
    if (this._error !== null) {
      throw this._error;
    }
  }

  async close() {
    if (this._closed) {
      return;
    }

    this._closed = true;
    this._notify();
  }

  // Records one JSON payload and returns the listener calls it triggers, so a
  // receiver can answer FFL before running caller code.
  _accept(body) {
    const event = new FFLHookEvent(JSON.parse(body));
    return this._publish(event);
  }

  _recordError(error) {
    this._error ??= error;
  }

  _publish(event) {
    this._history.push({ event });
    if (this._history.length > this._eventHistoryLimit) {
      this._history.shift();
    }

    const listenerCalls = [];

    for (const listener of this._listeners.get(event.name) ?? []) {
      listenerCalls.push([listener, event]);
    }

    if (event.semanticName !== null) {
      for (const listener of this._semanticListeners.get(event.semanticName) ?? []) {
        listenerCalls.push([listener, event]);
      }
    }

    for (const iterator of this._iterators) {
      iterator.events.push(event);
      iterator.notify?.();
    }

    return listenerCalls;
  }

  _dispatchListeners(listenerCalls) {
    if (listenerCalls.length === 0) {
      return;
    }

    setTimeout(() => {
      for (const [listener, event] of listenerCalls) {
        this._callListener(listener, event);
      }
    }, 0);
  }

  async _forward(body) {
    if (this._forwardURL === null) {
      return;
    }

    try {
      await fetch(this._forwardURL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(3000),
      });
    } catch (error) {
      // A third-party endpoint must not make the local FFL transfer fail.
      this._log(`Forwarding an FFL hook event to ${this._forwardURL} failed: ${error.message}`);
    }
  }

  _callListener(listener, event) {
    try {
      listener(event);
    } catch (error) {
      this._recordError(error);
    }
  }

  _notify() {
    for (const iterator of this._iterators) {
      iterator.notify?.();
    }
  }
}
