// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { PUBLIC_SDK } from '../docs/config.js';

class PlaygroundSDK {
  static SHARED_MODULES = ['_operations.js', '_runtime.js', 'base.js', 'events.js', 'models.js'];

  static BROWSER_ASSETS = [
    'browser/addons/Browser.py',
    'browser/runtime-assets/unkernel/0.2.0-261128-df6d726/alpine.erofs',
    'browser/runtime-assets/unkernel/UPSTREAM.md',
  ];

  static async run(check) {
    const source = new URL('../src/ffl/', import.meta.url);
    const destination = new URL('../', PUBLIC_SDK.url);
    const browserFiles = (await readdir(new URL('browser/', source)))
      .filter((name) => name.endsWith('.js')).map((name) => 'browser/' + name);

    for (const name of [...this.SHARED_MODULES, ...browserFiles, ...this.BROWSER_ASSETS]) {
      const bytes = await readFile(new URL(name, source));
      const target = new URL(name, destination);
      if (check) {
        assert.deepEqual(await readFile(target), bytes, 'Published SDK differs from source: ' + name);
      } else {
        await mkdir(new URL('.', target), { recursive: true });
        await writeFile(target, bytes);
      }
    }
  }
}

await PlaygroundSDK.run(process.argv.includes('--check'));
