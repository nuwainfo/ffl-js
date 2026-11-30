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

import type { Readable } from 'node:stream';

import type { FFLClientBase, ShareBinding } from './base.js';
import type { DownloadResult, DownloadSession, KeygenResult } from './models.js';
import type { APEProcessResult, ProcessSession } from './_runtime.js';

export type { ShareContentOptions, ShareOptions } from './base.js';

export interface DownloadOptions {
  outputPath?: string | null;
  resume?: boolean;
  authUser?: string | null;
  authPassword?: string | null;
  proxy?: string | null;
  recipientAuth?: string | null;
  pickupCode?: string | null;
  recipientPrivateKey?: string | null;
  signal?: AbortSignal | null;
  enableReporting?: boolean;
  hookURL?: string | null;
  logLevel?: string | null;
  logFile?: string | null;
}

export interface DownloadStreamOptions extends Omit<DownloadOptions, 'outputPath'> {}

export interface KeygenOptions {
  enableReporting?: boolean;
  logLevel?: string | null;
  logFile?: string | null;
}

export interface LowLevelBinding extends ShareBinding {
  download(parameters: Record<string, unknown>): Promise<ProcessSession>;
  keygen(parameters?: Record<string, unknown>): Promise<APEProcessResult>;
}

export type NodeDownloadSession = DownloadSession<Readable, Buffer>;

export class FFLClient extends FFLClientBase<string | readonly string[], Readable, Readable> {
  constructor(binding?: LowLevelBinding);
  download(url: string, options?: DownloadOptions): Promise<DownloadResult>;
  startDownload(url: string, options?: DownloadOptions): Promise<NodeDownloadSession>;
  downloadStream(
    url: string,
    options?: DownloadStreamOptions,
  ): Promise<NodeDownloadSession>;
  keygen(name?: string | null, options?: KeygenOptions): Promise<KeygenResult>;
}
