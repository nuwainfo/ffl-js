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

import type { APEProcessResult, ProcessSession, RawOptions } from './_runtime.js';
import type { ShareSession } from './models.js';

export interface ShareOptions {
  name?: string | null;
  e2ee?: boolean;
  authUser?: string | null;
  authPassword?: string | null;
  maxDownloads?: number | null;
  timeoutSeconds?: number | null;
  hookURL?: string | null;
  captureHookEvents?: boolean;
  eventHistoryLimit?: number;
  proxy?: string | null;
  exclude?: string | null;
  recipientAuth?: string | null;
  pickupCode?: string | null;
  recipientPublicKey?: string | null;
  recipientEmail?: string | null;
  recipientOTPAPIBase?: string | null;
  alias?: string | null;
  receipt?: string | boolean | null;
  receiptConfirm?: string | boolean | null;
  forceRelay?: boolean;
  upload?: string | boolean | null;
  resumeUpload?: boolean;
  vfs?: boolean;
  preferredTunnel?: string | null;
  port?: number | null;
  invite?: boolean;
  pause?: number | null;
  enableReporting?: boolean;
  qr?: string | boolean | null;
  stdinCache?: string | null;
  logLevel?: string | null;
  logFile?: string | null;
}

export interface ShareContentOptions extends ShareOptions {
  name?: string;
}

export interface ShareBinding {
  version(parameters?: Record<string, unknown>): Promise<string>;
  share(parameters?: Record<string, unknown>): Promise<ProcessSession>;
  raw(
    arguments_: readonly unknown[],
    options?: RawOptions,
  ): Promise<APEProcessResult | ProcessSession>;
}

export abstract class FFLClientBase<TSources, TReadable, TStream> {
  constructor(binding: ShareBinding);
  version(): Promise<string>;
  share(sources: TSources, options?: ShareOptions): Promise<ShareSession<TStream>>;
  shareText(text: string, options?: ShareContentOptions): Promise<ShareSession<TStream>>;
  shareBytes(data: Uint8Array, options?: ShareContentOptions): Promise<ShareSession<TStream>>;
  shareStream(readable: TReadable, options?: ShareContentOptions): Promise<ShareSession<TStream>>;
  raw(
    arguments_: readonly unknown[],
    options?: RawOptions,
  ): Promise<APEProcessResult | ProcessSession>;
}
