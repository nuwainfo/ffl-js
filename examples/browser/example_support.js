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

// Explains what a page needs before it loads the FFL browser SDK, so the
// examples fail with a reason instead of a blank console error.
export class ExampleSupport {
  static SDK_URL = new URL('../../src/ffl/browser/index.js', import.meta.url);

  static problems() {
    const problems = [];

    if (typeof WebAssembly.Suspending !== 'function') {
      problems.push(
        'This browser has no JSPI (WebAssembly JavaScript Promise Integration). '
        + 'Use Chrome or Edge 137 or later.',
      );
    }

    if (!globalThis.crossOriginIsolated) {
      problems.push(
        'The page is not cross-origin isolated. Run `node scripts/serve.js` in the '
        + 'ffl-js checkout and open the URL it prints.',
      );
    }

    return problems;
  }

  static async loadSDK() {
    const problems = ExampleSupport.problems();
    if (problems.length > 0) {
      throw new Error(problems.join(' '));
    }

    try {
      return await import(ExampleSupport.SDK_URL.href);
    } catch (error) {
      throw new Error(
        `Could not load ${ExampleSupport.SDK_URL.href} (${error.message}). Serve the `
        + 'repository root, for example with `node scripts/serve.js`, not only examples/.',
      );
    }
  }
}
