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

export type FFLSemanticEventName = 'ready' | 'started' | 'progress' | 'completed' | 'failed';

export class FFLHookEvent {
  constructor(raw: Readonly<Record<string, unknown>>);
  readonly name: string;
  readonly semanticName: FFLSemanticEventName | null;
  readonly timestamp: string | null;
  readonly data: Readonly<Record<string, unknown>>;
  readonly raw: Readonly<Record<string, unknown>>;
}

export abstract class FFLEventHub {
  constructor(
    forwardURL: string | null,
    eventHistoryLimit: number,
    log: (message: string) => void,
  );
  /** The value FFL receives as --hook. */
  readonly hookTarget: string;
  readonly history: readonly FFLHookEvent[];
  on(name: string, listener: (event: FFLHookEvent) => void): void;
  onSemantic(name: FFLSemanticEventName, listener: (event: FFLHookEvent) => void): void;
  events(): AsyncGenerator<FFLHookEvent>;
  raiseIfError(): void;
  close(): Promise<void>;
}
