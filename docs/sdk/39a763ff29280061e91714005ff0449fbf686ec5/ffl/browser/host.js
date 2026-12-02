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

// An APEHost (see _runtime.d.ts) that runs the APE inside an unkernel guest.
// Processes are guest programs on pipes; runtime files live in the guest's
// /tmp and are read through short guest commands.

class UnkernelAPEChild {
  static exitStatus(end) {
    if (end.type === 'exit') {
      return { code: end.code, signal: null };
    }

    if (end.type === 'signal') {
      return { code: null, signal: `SIG${end.signal}` };
    }

    return { code: null, signal: null };
  }

  constructor(subprocess, log) {
    this._process = subprocess;
    this._log = log;
    this._streams = { stdout: subprocess.stdout, stderr: subprocess.stderr };
    this._inputAbort = null;
    this._emitLog(`[ffl.com PID ${this.pid}] started`);
    this.exited = subprocess.ended.then((end) => {
      const status = UnkernelAPEChild.exitStatus(end);
      this._emitLog(`[ffl.com PID ${this.pid}] exited: code=${status.code ?? 'none'}, signal=${status.signal ?? 'none'}`);
      return status;
    });
  }

  _emitLog(message) {
    try {
      this._log(message);
    } catch (error) {
      console.error('FFL diagnostic listener failed', error);
    }
  }

  get pid() {
    return this._process.pid;
  }

  get stdout() {
    return this._streams.stdout;
  }

  get stderr() {
    return this._streams.stderr;
  }

  get exitCode() {
    return this._process.exitCode;
  }

  kill(signal) {
    this._process.kill(signal);
  }

  // A stream that ends with an error leaves the process result without its
  // tail; the error is logged, and the exit status still reports the failure.
  async _readAll(stream, onChunk) {
    try {
      for await (const chunk of stream) {
        onChunk(chunk);
      }
    } catch (error) {
      this._log(`Reading guest process output failed: ${error.message}`);
    }
  }

  // The guest only reports the exit once both streams are read, so a collected
  // stream is read here and the caller gets the other branch of a tee.
  collectText(streamName) {
    const [collected, exposed] = this._streams[streamName].tee();
    const decoder = new TextDecoder();
    const chunks = [];
    let pending = '';
    const publish = (text, flush = false) => {
      pending += text;
      const lines = pending.split(/\r\n|\n|\r/);
      pending = lines.pop();

      for (const line of lines) {
        if (line) {
          this._emitLog(`[ffl.com PID ${this.pid} ${streamName}] ${line}`);
        }
      }

      if (flush && pending) {
        this._emitLog(`[ffl.com PID ${this.pid} ${streamName}] ${pending}`);
        pending = '';
      }
    };

    this._streams[streamName] = exposed;
    this._readAll(collected, (chunk) => {
      const text = decoder.decode(chunk, { stream: true });
      chunks.push(text);
      publish(text);
    }).then(() => {
      const tail = decoder.decode();
      chunks.push(tail);
      publish(tail, true);
    });

    return () => chunks.join('');
  }

  discardStdout() {
    if (!this._streams.stdout.locked) {
      this._streams.stdout.cancel().catch((error) => {
        this._log(`Discarding guest process output failed: ${error.message}`);
      });
    }
  }

  async pipeInput(source) {
    if (typeof source === 'string' || source instanceof Uint8Array) {
      const writer = this._process.stdin.getWriter();
      await writer.write(source);
      await writer.close();
      return;
    }

    this._inputAbort = new AbortController();
    await source.pipeTo(this._process.stdin, { signal: this._inputAbort.signal });
  }

  isClosedInputError(error) {
    return error?.code === 'EPIPE' || error?.name === 'AbortError';
  }

  releaseInput() {
    this._inputAbort?.abort();
  }
}

export class UnkernelAPEHost {
  static MISSING_EXIT_CODE = 3;

  // Guest shell prefix: a missing file "$1" exits with MISSING_EXIT_CODE.
  static _REQUIRE_FILE = `[ -f "$1" ] || exit ${UnkernelAPEHost.MISSING_EXIT_CODE};`;

  static MAX_READ_BYTES = 1024 * 1024;

  constructor(vm, binaryPath, { environment = {}, log }) {
    this._vm = vm;
    this._binaryPath = binaryPath;
    this._environment = Object.freeze({ ...environment });
    this._log = log;
  }

  get pollIntervalMilliseconds() {
    return 250;
  }

  // FFL runs on an emulated CPU here, so it starts several times slower.
  get readyTimeoutFactor() {
    return 6;
  }

  async _exec(script, args, encoding = 'utf8') {
    const result = await this._vm.exec('/bin/sh', ['-c', script, 'sh', ...args], {
      user: 'root',
      encoding,
    });
    if (result.exitCode === UnkernelAPEHost.MISSING_EXIT_CODE) {
      return null;
    }

    if (result.exitCode !== 0) {
      const stderr = typeof result.stderr === 'string'
        ? result.stderr
        : new TextDecoder().decode(result.stderr);
      throw new Error(`Guest command failed (${result.exitCode}): ${stderr.trim()}`);
    }

    return result.stdout;
  }

  async spawn(argv, { input = false } = {}) {
    // The guest starts from the SDK's default environment, so there is no
    // inherited variable to unset.
    const subprocess = await this._vm.spawn(
      '/bin/sh',
      ['-c', 'exec "$0" "$@"', this._binaryPath, ...argv],
      { pty: false, user: 'root', env: { ...this._environment } },
    );

    if (!input) {
      await subprocess.stdin.close();
    }

    return new UnkernelAPEChild(subprocess, this._log);
  }

  async createRuntimeDirectory() {
    return (await this._exec('mktemp -d /tmp/apebind-XXXXXX', [])).trim();
  }

  joinPath(directory, name) {
    return `${directory}/${name}`;
  }

  readText(path) {
    return this._exec(`${UnkernelAPEHost._REQUIRE_FILE} cat "$1"`, [path]);
  }

  async fileSize(path) {
    const size = await this._exec(`${UnkernelAPEHost._REQUIRE_FILE} wc -c < "$1"`, [path]);
    return size === null ? null : Number(size.trim());
  }

  async readFileFrom(path, offset) {
    const output = await this._exec(
      `${UnkernelAPEHost._REQUIRE_FILE} wc -c < "$1"; tail -c +"$(($2 + 1))" "$1" | head -c "$3"`,
      [path, String(offset), String(UnkernelAPEHost.MAX_READ_BYTES)],
      'buffer',
    );
    if (output === null) {
      return null;
    }

    const newline = output.indexOf(0x0a);
    return {
      size: Number(new TextDecoder().decode(output.subarray(0, newline)).trim()),
      bytes: output.subarray(newline + 1),
    };
  }

  async removeDirectory(path) {
    await this._exec('rm -rf -- "$1"', [path]);
  }

  failureGuidance() {
    return '';
  }
}
