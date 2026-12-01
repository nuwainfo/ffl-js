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

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RepositoryServer } from '../../scripts/serve.js';
import * as ffl from '../../src/ffl/index.js';
import { withTestDirectory } from '../real/helpers.js';

export { RepositoryServer };

// Headless Chrome or Edge driven through the DevTools protocol.
export class HeadlessBrowser {
  static CANDIDATES = [
    process.env.FFL_TEST_BROWSER,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];

  static executable() {
    return HeadlessBrowser.CANDIDATES.find((path) => path && existsSync(path)) ?? null;
  }

  static async _waitForDevToolsPort(profile, child) {
    const portFile = join(profile, 'DevToolsActivePort');

    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (child.exitCode !== null) {
        throw new Error(`The browser exited with ${child.exitCode} before DevTools started`);
      }

      if (existsSync(portFile)) {
        const [port, path] = (await readFile(portFile, 'utf8')).trim().split('\n');
        if (path !== undefined) {
          return `ws://127.0.0.1:${port}${path}`;
        }
      }

      await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    }

    throw new Error('The browser did not open its DevTools port');
  }

  static async launch(executable) {
    const profile = await mkdtemp(join(tmpdir(), 'ffl-js-browser-'));
    const child = spawn(executable, [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ], { stdio: 'ignore' });

    try {
      const browser = new HeadlessBrowser(child, profile);
      await browser._connect(await HeadlessBrowser._waitForDevToolsPort(profile, child));
      return browser;
    } catch (error) {
      child.kill();
      await rm(profile, { recursive: true, force: true, maxRetries: 10 });
      throw error;
    }
  }

  constructor(child, profile) {
    this._child = child;
    this._profile = profile;
    this._socket = null;
    this._nextID = 1;
    this._pending = new Map();
    this._listeners = new Set();
  }

  _connect(url) {
    this._socket = new WebSocket(url);
    this._socket.addEventListener('message', ({ data }) => this._receive(JSON.parse(data)));

    return new Promise((resolveOpen, rejectOpen) => {
      this._socket.addEventListener('open', resolveOpen, { once: true });
      this._socket.addEventListener('error', () => rejectOpen(new Error('DevTools connection failed')), { once: true });
    });
  }

  _receive(message) {
    if (message.id === undefined) {
      for (const listener of this._listeners) {
        listener(message);
      }

      return;
    }

    const pending = this._pending.get(message.id);
    this._pending.delete(message.id);

    if (message.error !== undefined) {
      pending.reject(new Error(`${message.error.message}: ${message.error.data ?? ''}`));
      return;
    }

    pending.resolve(message.result);
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this._nextID;
    this._nextID += 1;
    this._socket.send(JSON.stringify({ id, method, params, sessionId }));

    return new Promise((resolveSend, rejectSend) => {
      this._pending.set(id, { resolve: resolveSend, reject: rejectSend });
    });
  }

  onEvent(listener) {
    this._listeners.add(listener);
  }

  async openPage(url, configure = null) {
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new BrowserPage(this, sessionId);

    await this.send('Runtime.enable', {}, sessionId);
    await this.send('Log.enable', {}, sessionId);
    await this.send('Page.enable', {}, sessionId);
    if (configure !== null) {
      await configure(page);
    }

    await this.send('Page.navigate', { url }, sessionId);
    return page;
  }

  allowDownloads(directory) {
    return this.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: directory,
    });
  }

  async close() {
    this._socket?.close();
    this._child.kill();
    await new Promise((resolveExit) => {
      if (this._child.exitCode !== null) {
        resolveExit();
        return;
      }

      this._child.once('exit', resolveExit);
    });
    await rm(this._profile, { recursive: true, force: true, maxRetries: 10 });
  }
}

export class BrowserPage {
  constructor(browser, sessionId) {
    this._browser = browser;
    this._sessionId = sessionId;
    this.console = [];

    browser.onEvent((message) => {
      if (message.sessionId !== sessionId) {
        return;
      }

      if (message.method === 'Runtime.consoleAPICalled') {
        this.console.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
      }

      if (message.method === 'Log.entryAdded') {
        this.console.push(message.params.entry.text);
      }

      if (message.method === 'Runtime.exceptionThrown') {
        this.console.push(`exception: ${message.params.exceptionDetails.exception?.description}`);
      }
    });
  }

  async blockRequests(urls) {
    await this._browser.send('Network.enable', {}, this._sessionId);
    await this._browser.send('Network.setBlockedURLs', { urls }, this._sessionId);
  }

  async setOffline(offline) {
    await this._browser.send('Network.enable', {}, this._sessionId);
    await this._browser.send('Network.emulateNetworkConditions', {
      offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    }, this._sessionId);
  }

  setViewport(width, height) {
    return this._browser.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 2, mobile: true,
    }, this._sessionId);
  }

  // Runs `expression` in the page and returns its awaited, JSON-serialised value.
  async evaluate(expression) {
    const { result, exceptionDetails } = await this._browser.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }, this._sessionId);

    if (exceptionDetails !== undefined) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }

    return result.value;
  }

  async waitFor(expression, timeoutMilliseconds = 30000) {
    const deadline = Date.now() + timeoutMilliseconds;

    while (Date.now() < deadline) {
      if (await this.evaluate(`Boolean(${expression})`)) {
        return;
      }

      await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    }

    throw new Error(`Timed out waiting for ${expression}; console:\n${this.console.join('\n')}`);
  }
}

// A real recipient browser owns the entire automatic download, from rendering
// the share page through saving the received file.
export class BrowserRecipient {
  static TIMEOUT_MS = 90000;

  static async receive(executable, link, filename, expected, inspectPage) {
    await withTestDirectory(async (directory) => {
      const browser = await HeadlessBrowser.launch(executable);
      let page = null;

      try {
        await browser.allowDownloads(directory);
        page = await browser.openPage(link);
        await inspectPage(page);

        const received = join(directory, filename);
        const deadline = Date.now() + this.TIMEOUT_MS;
        while (!existsSync(received) && Date.now() < deadline) {
          await new Promise((resolveWait) => setTimeout(resolveWait, 250));
        }

        assert.ok(existsSync(received), 'Recipient browser should save the shared file');
        assert.deepEqual(await readFile(received), expected,
          'The recipient browser should receive the original bytes');
      } catch (error) {
        error.message += `\nRecipient console:\n${page?.console.join('\n')}`;
        throw error;
      } finally {
        await browser.close();
      }
    });
  }
}

// One browser share, start to finish: the SDK creates the share, a recipient
// downloads and verifies the bytes, then the sender's session ends.
export class BrowserShareFlow {
  static EXPECTED_EVENTS = ['/share/available', '/transfer/complete'];

  static async download(link, expected) {
    let transferMode = null;

    await withTestDirectory(async (directory) => {
      const received = join(directory, 'received.bin');
      const result = await ffl.download(link, { outputPath: received });

      assert.equal(result.returnCode, 0, 'Node.js FFL should download the shared link');
      assert.deepEqual(
        await readFile(received),
        expected,
        'The downloaded bytes should be exactly what the page shared',
      );
      transferMode = result.transferMode;
    });

    return transferMode;
  }

  static async _describeFailure(error, page) {
    const probeLog = page === null
      ? []
      : await page.evaluate('window.shareProbe?.log ?? []').catch(
        (evaluationError) => [`(the VM log could not be read: ${evaluationError.message})`],
      );

    error.message += `\npage console:\n${page?.console.join('\n')}`
      + `\nVM log tail:\n${probeLog.slice(-40).join('\n')}`;
    return error;
  }

  // `startCall(origin)` returns the shareProbe call that starts the share.
  static async run(executable, startCall, expected, clientOptions = null, receive = null) {
    const server = await RepositoryServer.start();
    const browser = await HeadlessBrowser.launch(executable);
    let page = null;

    try {
      page = await browser.openPage(`${server.origin}/tests/browser/share.html`);
      await page.waitFor('window.shareProbe');
      if (clientOptions !== null) {
        await page.evaluate(`shareProbe.clientOptions = ${JSON.stringify(clientOptions)}`);
      }

      console.log('Starting browser share');
      const started = await page.evaluate(`shareProbe.${startCall(server.origin)}`);
      assert.match(started.link, /^https:\/\//, 'The page should get an FFL share link');

      const transferMode = receive === null
        ? await BrowserShareFlow.download(started.link, expected)
        : await receive(started.link, expected);

      const finished = await page.evaluate('shareProbe.finish()');

      assert.equal(finished.returnCode, 0, 'FFL in the page should exit cleanly after the download');
      assert.deepEqual(
        finished.events,
        BrowserShareFlow.EXPECTED_EVENTS,
        'The page should see the share become ready, then the transfer complete',
      );
      return { started, transferMode, transports: finished.transports };
    } catch (error) {
      throw await BrowserShareFlow._describeFailure(error, page);
    } finally {
      await browser.close();
      await server.close();
    }
  }
}
