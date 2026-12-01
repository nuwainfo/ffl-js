// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { BINARY_SHA256, BINARY_URL } from '../src/ffl/_operations.js';

class PlaygroundEngine {
  static CHUNK_SIZE = 2 * 1024 * 1024;

  static digest(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
  }

  static async publish() {
    const bytes = await readFile(BINARY_URL);
    const sha256 = this.digest(bytes);
    if (sha256 !== BINARY_SHA256) {
      throw new Error('The bundled engine does not match the SDK checksum');
    }

    const directory = new URL(`../docs/runtime-assets/${sha256}/`, import.meta.url);
    await mkdir(directory, { recursive: true });
    const chunks = [];

    for (let offset = 0; offset < bytes.length; offset += this.CHUNK_SIZE) {
      const data = bytes.subarray(offset, offset + this.CHUNK_SIZE);
      const name = `part-${String(chunks.length).padStart(3, '0')}.bin`;
      await writeFile(new URL(name, directory), data);
      chunks.push({ name, size: data.length, sha256: this.digest(data) });
    }

    const manifest = { size: bytes.length, sha256, chunks };
    await writeFile(new URL('manifest.json', directory), JSON.stringify(manifest, null, 2) + '\n');
    console.log(`Published ${chunks.length} verified engine chunks (${bytes.length} bytes)`);
  }
}

await PlaygroundEngine.publish();
