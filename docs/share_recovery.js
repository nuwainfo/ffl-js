// SPDX-License-Identifier: Apache-2.0

// Share availability is separate from guest network availability. Never
// download or start a recipient session just to check whether a link survives.
export class ShareRecovery {
  constructor({ onChange, onLog }) {
    this._onChange = onChange;
    this._log = onLog;
    this._session = null;
    this._network = 'connecting';
    this._interrupted = false;
    this._needsReset = false;
    this._revision = 0;
    this._controller = null;
  }

  get needsReset() {
    return this._needsReset;
  }

  get interrupted() {
    return this._interrupted;
  }

  attach(session, connectionState) {
    this._session = session;
    this._network = connectionState;
    if (connectionState === 'disconnected' || navigator.onLine === false) {
      this.interrupt();
    }
  }

  _cancelCheck() {
    this._revision += 1;
    this._controller?.abort();
    this._controller = null;
  }

  interrupt() {
    if (!this._session?.running) {
      return;
    }

    this._cancelCheck();
    this._interrupted = true;
    this._needsReset = true;
    this._log('Share connection interrupted; link withheld until verified');
    this._onChange('interrupted');
  }

  networkChanged(state) {
    this._network = state;
    if (state === 'disconnected') {
      this.interrupt();
    } else if (state === 'connected' && this._interrupted && document.visibilityState === 'visible') {
      void this.check();
    }
  }

  async check() {
    if (!this._session?.running || document.visibilityState !== 'visible') {
      return;
    }
    if (navigator.onLine === false || this._network === 'disconnected') {
      this.interrupt();
      return;
    }

    this._cancelCheck();
    const revision = this._revision;
    const controller = new AbortController();
    this._controller = controller;
    const session = this._session;
    this._onChange('checking');

    let result = 'unverified';
    try {
      // The Core handles HEAD without consuming a download. CORS must
      // expose the FFL server header before treating a response as proof.
      const response = await fetch(session.link, {
        method: 'HEAD',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      });
      if (response.ok && response.headers.has('FFL-Server')) {
        result = 'available';
      } else if (!response.ok) {
        result = 'unavailable';
      }

      this._log('Share HEAD verification: HTTP ' + response.status + ', ' + result);
    } catch (error) {
      if (!controller.signal.aborted) {
        this._log('Share HEAD could not be verified: ' + error.message);
      }
    } finally {
      if (revision === this._revision) {
        this._controller = null;
      }
    }

    if (revision !== this._revision || !session.running || document.visibilityState !== 'visible') {
      return;
    }
    if (result === 'available') {
      this._interrupted = false;
    } else if (result === 'unavailable') {
      this._interrupted = true;
      this._needsReset = true;
    }

    this._onChange(result);
  }

  close() {
    this._cancelCheck();
    this._session = null;
  }
}
