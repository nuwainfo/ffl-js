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
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';

const execFileAsync = promisify(execFile);
const currentDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(currentDirectory, '..', '..');


function runNpm(arguments_, options) {
  if (process.platform === 'win32') {
    return execFileAsync(
      process.env.ComSpec ?? 'cmd.exe',
      ['/d', '/s', '/c', 'npm.cmd', ...arguments_],
      options,
    );
  }

  return execFileAsync('npm', arguments_, options);
}


test('npm pack installs into a clean project and runs bundled ffl.com', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ffl-js-package-'));
  const packDirectory = join(directory, 'pack');
  const consumerDirectory = join(directory, 'consumer');

  await mkdir(packDirectory, { recursive: true });
  await mkdir(consumerDirectory, { recursive: true });

  const packed = await runNpm(
    ['pack', '--pack-destination', packDirectory],
    { cwd: projectRoot },
  );

  const tarballName = packed.stdout.trim().split('\n').at(-1);
  const tarballPath = join(packDirectory, tarballName);

  await writeFile(
    join(consumerDirectory, 'package.json'),
    JSON.stringify({ type: 'module', private: true }),
  );

  await runNpm(
    ['install', '--ignore-scripts', '--no-audit', '--no-fund', tarballPath],
    { cwd: consumerDirectory },
  );

  await writeFile(
    join(consumerDirectory, 'test.mjs'),
    "import { version } from '@nuwainfo/ffl-js'; console.log(await version());\n",
  );

  const executed = await execFileAsync('node', ['test.mjs'], { cwd: consumerDirectory });

  assert.match(executed.stdout, /FastFileLink/);

  const commandLine = await runNpm(
    ['exec', '--no-install', '--', 'ffl-js', '--version'],
    { cwd: consumerDirectory },
  );

  assert.match(commandLine.stdout, /FastFileLink/);

  // The browser entry resolves from the installed package, and its default
  // ffl.com is the installed binary with the recorded SHA-256.
  await writeFile(
    join(consumerDirectory, 'browser.mjs'),
    [
      "import { createHash } from 'node:crypto';",
      "import { readFile } from 'node:fs/promises';",
      "import { BrowserAssets, createFFL } from '@nuwainfo/ffl-js/browser';",
      'const { url, sha256 } = BrowserAssets.DEFAULTS.ffl;',
      "const digest = createHash('sha256').update(await readFile(new URL(url))).digest('hex');",
      'const distro = BrowserAssets.DEFAULTS.distro;',
      "const image = await readFile(new URL(distro.url));",
      "const distroMatches = createHash('sha256').update(image).digest('hex') === distro.sha256;",
      'console.log(JSON.stringify({ createFFL: typeof createFFL, matches: digest === sha256, distroMatches, distroSize: image.length }));',
      '',
    ].join('\n'),
  );

  const browserEntry = await execFileAsync('node', ['browser.mjs'], { cwd: consumerDirectory });

  assert.deepEqual(
    JSON.parse(browserEntry.stdout),
    { createFFL: 'function', matches: true, distroMatches: true, distroSize: 4046848 },
    'The installed browser entry must include the verified engine and Alpine image',
  );

  const installedPackage = JSON.parse(
    await readFile(join(consumerDirectory, 'node_modules', '@nuwainfo', 'ffl-js', 'package.json')),
  );

  assert.equal(installedPackage.dependencies, undefined);
  assert.match(installedPackage.description, /Node\.js and browsers/i,
    'Describe both supported application runtimes');
  assert.deepEqual(installedPackage.repository, {
    type: 'git', url: 'git+https://github.com/nuwainfo/ffl-js.git',
  }, 'Expose the source repository in npm');
  assert.equal(installedPackage.homepage, 'https://ffl-js.fastfilelink.com/',
    'Expose the public Playground in npm');
  assert.equal(installedPackage.bugs?.url, 'https://github.com/nuwainfo/ffl-js/issues',
    'Expose the project issue tracker in npm');

  const installedReadme = await readFile(
    join(consumerDirectory, 'node_modules', '@nuwainfo', 'ffl-js', 'README.md'),
    'utf8',
  );
  const links = [...installedReadme.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]);
  assert.ok(links.includes('https://github.com/nuwainfo/ffl-js/blob/main/guides/browser.md'),
    'The npm README links directly to the browser integration guide');
  assert.ok(links.includes('https://github.com/nuwainfo/ffl-js/blob/main/guides/development.md'),
    'The npm README links directly to the developer guide');
  assert.ok(links.includes('https://github.com/nuwainfo/ffl-js/blob/main/binding/README.md'),
    'The npm README links directly to the binding guide');
  assert.ok(links.every((link) => /^https:\/\//.test(link) || link.startsWith('#')),
    'Documentation links remain usable outside a repository checkout');

  const installedAddon = await readFile(join(
    consumerDirectory, 'node_modules', '@nuwainfo', 'ffl-js', 'src', 'ffl', 'browser', 'addons', 'Browser.py',
  ));
  const sourceAddon = await readFile(join(projectRoot, 'src', 'ffl', 'browser', 'addons', 'Browser.py'));
  assert.deepEqual(installedAddon, sourceAddon, 'The installed SDK must include its Browser backend source');
  if (process.platform !== 'win32') {
    const binary = await stat(
      join(consumerDirectory, 'node_modules', '@nuwainfo', 'ffl-js', 'src', 'ffl', 'bin', 'ffl.com'),
    );
    assert.notEqual(binary.mode & 0o111, 0);
  }
});
