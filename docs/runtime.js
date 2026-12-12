// SPDX-License-Identifier: Apache-2.0

import { SegmentedEngine } from './segmented_engine.js';

// One shared preparation per page. Download and verify the assets without
// starting a VM, opening a relay, or consuming a file picker gesture.
export class RuntimePreparation {
  static TIMEOUT_MS = 120000;

  constructor(sdkURL, engineManifests, onState) {
    this._sdkURL = sdkURL;
    this._engine = engineManifests === null ? null : new SegmentedEngine(engineManifests);
    this._onState = onState;
    this._pending = null;
  }

  async _load() {
    const controller = new AbortController();
    const startupSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(RuntimePreparation.TIMEOUT_MS)]);
    this._onState('loading');

    try {
      const { BrowserAssets, createFFL } = await this._abortable(import(this._sdkURL), startupSignal);
      const defaults = BrowserAssets.DEFAULTS;
      const sdk = await this._abortable(BrowserAssets.loadSDK(defaults.sdk), startupSignal);
      const support = await this._abortable(sdk.checkSupport(), startupSignal);
      if (!support.ok) {
        throw new Error(`This browser cannot run file sharing: ${support.problems.join('; ')}`);
      }

      // Keep the Playground independent of upstream mirror access policies.
      // Only substitute the exact image required by this SDK revision.
      const alpineSHA256 = '9d6c94d4bede21d514c1648d82a148b9033445de5e9cf2016ac1ba272b8ce961';
      const distro = defaults.distro.sha256 === alpineSHA256
        ? { url: new URL('./runtime-assets/unkernel/0.2.0-261128-df6d726/alpine.erofs', import.meta.url).href, sha256: alpineSHA256 }
        : defaults.distro;
      const specs = { kernel: defaults.kernel, distro, ffl: defaults.ffl };
      const labels = { kernel: 'runtime kernel', distro: 'system image', ffl: 'sharing engine' };
      const assets = await Promise.all(Object.entries(specs).map(async ([key, spec]) => {
        try {
          const bytes = key === 'ffl' && this._engine !== null
            ? await this._engine.load(spec.sha256, controller.signal)
            : await BrowserAssets.loadBytes(spec, labels[key], startupSignal);
          controller.signal.throwIfAborted();

          return [key, bytes];
        } catch (error) {
          const source = key === 'ffl' && this._engine !== null ? 'segmented download' : new URL(spec.url, location.href).origin;
          throw new Error(`Could not prepare ${labels[key]} from ${source}: ${error.message}`, { cause: error });
        }
      }));
      this._onState('ready');
      return { createFFL, assets: { sdk, ...Object.fromEntries(assets) } };
    } catch (error) {
      this._onState('failed');
      throw error;
    } finally {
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
