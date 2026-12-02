// SPDX-License-Identifier: Apache-2.0

// A screen wake lock belongs to one user-initiated share, not the preloader
// or guest VM. The browser can revoke it whenever the page is hidden.
export class ShareWakeLock {
  constructor(log, page = document, platform = navigator) {
    this._log = log;
    this._page = page;
    this._platform = platform;
    this._active = false;
    this._pending = null;
    this._lock = null;
    this._visibilityChanged = () => {
      if (this._page.visibilityState === 'visible') {
        void this._acquire();
      } else {
        void this._release();
      }
    };
  }

  async _releaseLock(lock) {
    try {
      if (!lock.released) {
        await lock.release();
      }
    } catch (error) {
      this._log('Screen wake lock: release failed: ' + error.message);
    }
  }

  _release() {
    const lock = this._lock;
    this._lock = null;

    return lock === null ? Promise.resolve() : this._releaseLock(lock);
  }

  async _request() {
    try {
      const lock = await this._platform.wakeLock.request('screen');
      this._log('Screen wake lock: acquired');
      lock.addEventListener('release', () => {
        if (this._lock === lock) {
          this._lock = null;
        }

        this._log('Screen wake lock: released');
      }, { once: true });

      if (!this._active || this._page.visibilityState !== 'visible') {
        await this._releaseLock(lock);
        return;
      }

      if (!lock.released) {
        this._lock = lock;
      }
    } catch (error) {
      this._log('Screen wake lock: request failed: ' + error.message);
    }
  }

  _acquire() {
    if (!this._active || this._page.visibilityState !== 'visible'
        || this._lock !== null || this._pending !== null) {
      return this._pending ?? Promise.resolve();
    }

    if (typeof this._platform.wakeLock?.request !== 'function') {
      this._log('Screen wake lock: unavailable');
      return Promise.resolve();
    }

    this._pending = this._request().finally(() => {
      this._pending = null;
    });

    return this._pending;
  }

  start() {
    if (this._active) {
      return;
    }

    this._active = true;
    this._page.addEventListener('visibilitychange', this._visibilityChanged);
    void this._acquire();
  }

  close() {
    this._active = false;
    this._page.removeEventListener('visibilitychange', this._visibilityChanged);

    return this._release();
  }
}
