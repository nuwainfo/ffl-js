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

import { BrowserAssets } from './assets.js';
import { SourceTreeFs } from './filesystem.js';
import { GuestConfiguration } from './configuration.js';
import { UnkernelAPEHost } from './host.js';
import { BrowserSenderBridge } from './rtc_bridge.js';
import { RelaySelection } from './relay_selection.js';
import { GuestNetwork } from './network.js';

// The unkernel Linux guest FFL runs in: it boots the VM, installs ffl.com,
// serves FFL's browser WebRTC backend, and mounts share sources.
export class FFLGuest {
  static BINARY_PATH = '/tmp/ffl.com';

  static SHARE_ROOT = '/share';

  static _environment(bridgeToken, relay, configuration) {
    return {
      STATIC_SERVER: 'https://fastfilelink.com',
      HOME: '/root',
      ...configuration.environment,
      LANG: 'C.UTF-8',
      PYTHONUNBUFFERED: '1',
      // The guest has no reachable listening socket for direct TCP P2P.
      DISABLE_P2P: '1',
      FFL_WEBRTC_SENDER_BACKEND_PATH: 'addons.Browser.BrowserRTCPeer',
      FFL_RTC_BRIDGE_TOKEN: bridgeToken,
      // One encrypted transfer chunk must fit one DataChannel message.
      TRANSFER_CHUNK_SIZE: '49152',
      ...(relay === null ? {} : {
        FFL_TUNNEL_DOMAIN: relay.domain,
        BUILTIN_TUNNELS: relay.domain,
      }),
    };
  }

  static _distroDisk(bytes, sdk) {
    if (bytes.length % 512 !== 0) {
      throw new Error('The Alpine image size is not sector aligned');
    }

    return {
      size: bytes.length,
      readOnly: true,
      flags: sdk.F_RO,
      read(offset, views) {
        let position = offset;

        for (const view of views) {
          view.fill(0);
          view.set(bytes.subarray(position, position + view.length));
          position += view.length;
        }
      },
      write() {
        throw new Error('The Alpine image is read-only');
      },
    };
  }

  static async _installBinary(vm, fflBytes) {
    const assets = await SourceTreeFs.create(new File([fflBytes], 'ffl.com'), { mode: 0o555 });
    const mount = await vm.mount('/ffl-assets', assets, { readOnly: true });

    try {
      const result = await vm.exec('/bin/sh', [
        '-c',
        'cp /ffl-assets/ffl.com "$1" && chmod 700 "$1"',
        'sh',
        FFLGuest.BINARY_PATH,
      ], { user: 'root' });
      if (result.exitCode !== 0) {
        throw new Error(`Could not install ffl.com in the guest: ${result.stderr.trim()}`);
      }
    } finally {
      await mount.unmount();
    }
  }

  // Runtime assets have defaults in BrowserAssets.DEFAULTS. RelaySelection owns
  // network discovery and pairing; `sdk` may also be the module itself.
  static async boot({
    wisp,
    tunnel,
    tunnels,
    tunnelsAPI,
    configuration = {},
    sdk = BrowserAssets.DEFAULTS.sdk,
    kernel = BrowserAssets.DEFAULTS.kernel,
    distro = BrowserAssets.DEFAULTS.distro,
    ffl = BrowserAssets.DEFAULTS.ffl,
    memoryMiB = 512,
    signal = null,
    onLog = () => {},
  } = {}) {
    const guestConfiguration = new GuestConfiguration(configuration);
    const sdkModule = await BrowserAssets.loadSDK(sdk);
    const support = await sdkModule.checkSupport();
    if (!support.ok) {
      throw new Error(`This browser cannot run FFL: ${support.problems.join('; ')}`);
    }

    const network = await RelaySelection.resolve({ wisp, tunnel, tunnels, tunnelsAPI, signal, onLog });

    const [kernelBytes, distroBytes, fflBytes] = await Promise.all([
      BrowserAssets.loadBytes(kernel, 'unkernel kernel', signal),
      BrowserAssets.loadBytes(distro, 'Alpine image', signal),
      BrowserAssets.loadBytes(ffl, 'ffl.com', signal),
    ]);

    const guestNetwork = new GuestNetwork(sdkModule, network.wisp, onLog);
    const vm = await sdkModule.createKernel({
      kernel: kernelBytes,
      distro: FFLGuest._distroDisk(distroBytes, sdkModule),
      memoryMiB,
      cpus: 1,
      worker: false,
      net: guestNetwork.backend,
      signal: signal ?? undefined,
      log: onLog,
    });

    try {
      await FFLGuest._installBinary(vm, fflBytes);
      await guestConfiguration.install(vm, signal);
    } catch (error) {
      await vm.stop();
      throw error;
    }

    return new FFLGuest(vm, onLog, network.relay, guestConfiguration, guestNetwork);
  }

  constructor(vm, log, relay, configuration, network) {
    this.vm = vm;
    this.log = log;
    this._relay = relay;
    this._network = network;
    this._transportListeners = new Set();
    this._bridge = new BrowserSenderBridge(vm, {
      onTransport: (transport) => this._notifyTransport(transport),
      onLog: log,
    });
    this.host = new UnkernelAPEHost(vm, FFLGuest.BINARY_PATH, {
      environment: FFLGuest._environment(this._bridge.token, this._relay, configuration),
      log,
    });
    this._mountCount = 0;
  }

  get relay() {
    return this._relay;
  }

  get connectionState() {
    return this._network.state;
  }

  onConnectionState(listener) {
    return this._network.subscribe(listener);
  }

  _notifyTransport(transport) {
    for (const listener of this._transportListeners) {
      listener(transport);
    }
  }

  onTransport(listener) {
    this._transportListeners.add(listener);
    return () => this._transportListeners.delete(listener);
  }

  // Mounts the sources read-only at their own /share/<n>; release() unmounts.
  async mountSources(sources, fallbackName) {
    const tree = await SourceTreeFs.create(sources, { fallbackName });
    this._mountCount += 1;

    const mountPoint = `${FFLGuest.SHARE_ROOT}/${this._mountCount}`;
    const mount = await this.vm.mount(mountPoint, tree, { readOnly: true });

    return {
      paths: tree.names.map((name) => `${mountPoint}/${name}`),
      release: () => mount.unmount(),
    };
  }

  async stop() {
    this._bridge.close();
    await this.vm.stop();
  }
}
