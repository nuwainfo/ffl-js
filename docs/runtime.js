// SPDX-License-Identifier: Apache-2.0

// One shared preparation per page. Download and verify the assets without
// starting a VM, opening a relay, or consuming a file picker gesture.
export class RuntimePreparation {
  static TIMEOUT_MS = 120000;

  constructor(sdkURL, fflURL, onState) {
    this._sdkURL = sdkURL;
    this._fflURL = fflURL;
    this._onState = onState;
    this._pending = null;
  }

  async _load() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error('Runtime preparation timed out')), RuntimePreparation.TIMEOUT_MS);
    this._onState('loading', 'Loading file sharing engine…');

    try {
      const { BrowserAssets, createFFL } = await this._abortable(import(this._sdkURL), controller.signal);
      const defaults = BrowserAssets.DEFAULTS;
      const sdk = await this._abortable(BrowserAssets.loadSDK(defaults.sdk), controller.signal);
      const support = await this._abortable(sdk.checkSupport(), controller.signal);
      if (!support.ok) {
        throw new Error(`This browser cannot run file sharing: ${support.problems.join('; ')}`);
      }

      const ffl = this._fflURL === null ? defaults.ffl : { url: this._fflURL, sha256: defaults.ffl.sha256 };
      const specs = { kernel: defaults.kernel, distro: defaults.distro, ffl };
      const labels = { kernel: 'runtime kernel', distro: 'system image', ffl: 'sharing engine' };
      let loaded = 0;
      const assets = await Promise.all(Object.entries(specs).map(async ([key, spec]) => {
        try {
          const bytes = await BrowserAssets.loadBytes(spec, labels[key], controller.signal);
          controller.signal.throwIfAborted();
          loaded += 1;
          this._onState('loading', `Preparing file sharing… ${loaded}/3 components ready`);
          return [key, bytes];
        } catch (error) {
          throw new Error(`Could not prepare ${labels[key]} from ${new URL(spec.url, location.href).origin}: ${error.message}`, { cause: error });
        }
      }));
      this._onState('ready', 'File sharing engine ready.');
      return { createFFL, assets: { sdk, ...Object.fromEntries(assets) } };
    } catch (error) {
      this._onState('failed', 'Preparation failed. Retry when ready.');
      throw error;
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  }

  _abortable(promise, signal) {
    if (!signal) {
      return promise;
    }

    return new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason);
      if (signal.aborted) {
        abort();
        return;
      }

      signal.addEventListener('abort', abort, { once: true });
      promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  }

  prepare(signal = null) {
    signal?.throwIfAborted();
    if (this._pending === null) {
      this._pending = this._load().catch((error) => {
        this._pending = null;
        throw error;
      });
    }

    return this._abortable(this._pending, signal);
  }
}
