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

import type { FFLClientBase, ShareContentOptions, ShareOptions } from '../base.js';
import type { ShareSession as PlatformShareSession } from '../models.js';

export type { ShareContentOptions, ShareOptions } from '../base.js';
export { FFLEventHub, FFLHookEvent } from '../events.js';
export type { FFLSemanticEventName } from '../events.js';
export { APEProcessError, APETimeoutError } from '../_runtime.js';

/** A URL, the bytes themselves, or a URL whose content must have this SHA-256. */
export type BrowserAssetSource =
  | string
  | URL
  | Blob
  | ArrayBuffer
  | Uint8Array
  | { url: string | URL; sha256?: string };

export interface RelayCandidate {
  domain: string;
  /** Defaults to wss://wisp.<domain>/. */
  wisp?: string;
}

export interface SelectedRelay {
  readonly domain: string;
  readonly wisp: string;
  readonly latencyMs: number;
}

/** Branding of the recipient's download page. */
export interface BrandConfiguration {
  title?: string;
  whiteLabelName?: string;
  logoUrl?: string;
  logoLink?: string;
  backgroundImageUrl?: string | null;
  backgroundColor?: string;
  headerColor?: string;
  headerTextColor?: string;
  footerColor?: string;
  footerTextColor?: string;
  normalTextColor?: string;
  enhanceTextColor?: string;
  navItems?: readonly { text: string; link: string }[];
  footerNote?: string;
  footerAlign?: string;
  downloadNote?: string;
  downloadNoteTextColor?: string;
}

export interface ICEServerConfiguration {
  urls: string | readonly string[];
  username?: string;
  credential?: string;
}

export interface ICEConfiguration {
  servers: readonly ICEServerConfiguration[];
}

export interface BrowserConfiguration {
  brand?: BrandConfiguration;
  ice?: ICEConfiguration;
}

export interface BrowserFFLOptions {
  /** Optional recipient branding and connection configuration for this client. */
  configuration?: BrowserConfiguration;
  /** Explicit Bore candidates; bypasses the discovery API. */
  tunnels?: readonly (string | RelayCandidate)[];
  /** Discovery endpoint; defaults to https://fastfilelink.com/api/tunnels. */
  tunnelsAPI?: string | URL;
  /** Explicit Wisp endpoint(s), instead of discovery or a candidate list. */
  wisp?: string | readonly string[];
  /** Explicit Bore domain paired with a single Wisp endpoint. */
  tunnel?: string;
  /** The unkernel web module, or its URL. */
  sdk?: string | URL | { createKernel(...args: unknown[]): unknown };
  kernel?: BrowserAssetSource;
  distro?: BrowserAssetSource;
  ffl?: BrowserAssetSource;
  memoryMiB?: number;
  signal?: AbortSignal | null;
  /** Runtime diagnostics and FFL process stdout/stderr lines (may contain sensitive data). */
  onLog?: (message: string) => void;
}

export interface BrowserAssetDefaults {
  readonly wisp: string;
  readonly sdk: string;
  readonly kernel: { readonly url: string; readonly sha256: string };
  readonly distro: { readonly url: string; readonly sha256: string };
  readonly ffl: { readonly url: string; readonly sha256: string };
}

export class BrowserAssets {
  static readonly UNKERNEL_VERSION: string;
  static readonly DEFAULTS: BrowserAssetDefaults;
  static loadBytes(
    spec: BrowserAssetSource,
    label: string,
    signal?: AbortSignal | null,
  ): Promise<Uint8Array>;
  static loadSDK(spec: BrowserFFLOptions['sdk']): Promise<unknown>;
}

/**
 * What a browser share reads: Files (a FileList from <input webkitdirectory>
 * keeps its folder structure), a Blob with the `name` option, or File System
 * Access handles, including OPFS handles.
 */
export type BrowserShareSource =
  | File
  | Blob
  | FileSystemFileHandle
  | FileSystemDirectoryHandle
  | FileList
  | ReadonlyArray<File | FileSystemFileHandle | FileSystemDirectoryHandle>;

/** Guest network transport status; connected does not imply a share link is valid. */
export type BrowserConnectionState = 'connecting' | 'connected' | 'disconnected';

export interface BrowserTransport {
  transport: 'WebRTC (direct)' | 'WebRTC (TURN)' | 'WebRTC';
  bytesSent: number;
}

/** The unkernel Linux guest a BrowserFFLClient runs ffl.com in. */
export class FFLGuest {
  static boot(options?: BrowserFFLOptions): Promise<FFLGuest>;
  readonly vm: unknown;
  /** Selected Bore/Wisp pair, or null for a general-purpose Wisp endpoint. */
  readonly relay: SelectedRelay | null;
  readonly connectionState: BrowserConnectionState;
  /** Replays current state immediately, then changes. Returns an unsubscribe function. */
  onConnectionState(listener: (state: BrowserConnectionState) => void): () => void;
  /** Returns a function that removes the listener. */
  onTransport(listener: (transport: BrowserTransport) => void): () => void;
  stop(): Promise<void>;
}

export type ShareSession = PlatformShareSession<ReadableStream<Uint8Array>>;
export declare const ShareSession: typeof PlatformShareSession;

export class BrowserFFLClient extends FFLClientBase<
  BrowserShareSource,
  ReadableStream<Uint8Array>,
  ReadableStream<Uint8Array>
> {
  static create(options?: BrowserFFLOptions): Promise<BrowserFFLClient>;
  constructor(guest: FFLGuest);
  /** The unkernel VM FFL runs in. */
  readonly vm: unknown;
  /** Selected Bore/Wisp pair, or null for a general-purpose Wisp endpoint. */
  readonly relay: SelectedRelay | null;
  readonly connectionState: BrowserConnectionState;
  /** Replays current state immediately, then changes. Returns an unsubscribe function. */
  onConnectionState(listener: (state: BrowserConnectionState) => void): () => void;
  share(sources: BrowserShareSource, options?: ShareOptions): Promise<ShareSession>;
  shareText(text: string, options?: ShareContentOptions): Promise<ShareSession>;
  shareBytes(data: Uint8Array, options?: ShareContentOptions): Promise<ShareSession>;
  shareStream(
    readable: ReadableStream<Uint8Array>,
    options?: ShareContentOptions,
  ): Promise<ShareSession>;
  /** Returns a function that removes the listener. */
  onTransport(listener: (transport: BrowserTransport) => void): () => void;
  /** Stops every share and the VM. */
  close(): Promise<void>;
}

export function createFFL(options?: BrowserFFLOptions): Promise<BrowserFFLClient>;

export class GuestFsError extends Error {
  constructor(code: string, message?: string);
  readonly code: string;
}

export class SourceTreeFs {
  static create(
    sources: BrowserShareSource,
    options?: { fallbackName?: string | null; mode?: number },
  ): Promise<SourceTreeFs>;
  readonly names: readonly string[];
}
