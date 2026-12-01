// SPDX-License-Identifier: Apache-2.0

// Independently downloadable, content-addressed parts of the same engine.
// A slow but advancing download is allowed; only inactivity triggers retry.
export class SegmentedEngine {
  static CONCURRENCY = 4;

  static ATTEMPTS = 3;

  static IDLE_TIMEOUT_MS = 20000;

  static MAX_CHUNK_SIZE = 2 * 1024 * 1024;

  static MAX_ENGINE_SIZE = 100 * 1024 * 1024;

  static async _digest(bytes) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
  }

  static _validateManifest(manifest, expectedSHA) {
    if (manifest?.sha256 !== expectedSHA || !Number.isSafeInteger(manifest.size)
        || manifest.size <= 0 || manifest.size > this.MAX_ENGINE_SIZE
        || !Array.isArray(manifest.chunks) || manifest.chunks.length === 0) {
      throw new Error('Invalid sharing engine manifest');
    }

    let size = 0;
    for (const [index, part] of manifest.chunks.entries()) {
      if (part?.name !== `part-${String(index).padStart(3, '0')}.bin`
          || !Number.isSafeInteger(part.size) || part.size <= 0 || part.size > this.MAX_CHUNK_SIZE
          || !/^[a-f0-9]{64}$/.test(part.sha256)) {
        throw new Error('Invalid sharing engine segment');
      }

      size += part.size;
    }

    if (size !== manifest.size) {
      throw new Error('Sharing engine manifest size mismatch');
    }

    return manifest;
  }

  constructor(manifests) {
    this._manifests = manifests.map((url) => new URL(url));
    this._verified = new Map();
  }

  async _retry(label, signal, operation) {
    const failures = [];

    for (let attempt = 0; attempt < SegmentedEngine.ATTEMPTS; attempt += 1) {
      signal.throwIfAborted();
      const origin = this._manifests[attempt % this._manifests.length];

      try {
        return await operation(origin);
      } catch (error) {
        signal.throwIfAborted();
        failures.push(`${origin.origin}: ${error.message}`);
        if (attempt + 1 < SegmentedEngine.ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
        }
      }
    }

    throw new Error(`${label}: ${failures.join('; ')}`);
  }

  async _read(url, size, signal) {
    const controller = new AbortController();
    const downloadSignal = AbortSignal.any([signal, controller.signal]);
    let timer;
    let received = 0;
    let reader;

    const refreshDeadline = () => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(new Error(`No download progress for ${SegmentedEngine.IDLE_TIMEOUT_MS / 1000}s`)), SegmentedEngine.IDLE_TIMEOUT_MS);
    };
    refreshDeadline();

    try {
      const response = await fetch(url, { credentials: 'omit', signal: downloadSignal });
      if (!response.ok || response.body === null) {
        throw new Error(`HTTP ${response.status}`);
      }

      const bytes = new Uint8Array(size);
      reader = response.body.getReader();
      refreshDeadline();

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (received + value.byteLength > size) {
          throw new Error('Segment exceeds its expected size');
        }
        if (value.byteLength > 0) {
          bytes.set(value, received);
          received += value.byteLength;
          refreshDeadline();
        }
      }

      if (received !== size) {
        throw new Error('Incomplete segment');
      }

      return bytes;
    } catch (error) {
      throw new Error(`${error.message} (${received}/${size} bytes)`, { cause: error });
    } finally {
      clearTimeout(timer);
      controller.abort();
      reader?.releaseLock();
    }
  }

  async _loadPart(part, signal) {
    const existing = this._verified.get(part.sha256);
    if (existing !== undefined) {
      return existing;
    }

    const bytes = await this._retry(part.name, signal, async (manifest) => {
      const data = await this._read(new URL(part.name, manifest), part.size, signal);
      if (await SegmentedEngine._digest(data) !== part.sha256) {
        throw new Error('Segment checksum mismatch');
      }

      return data;
    });
    signal.throwIfAborted();
    this._verified.set(part.sha256, bytes);

    return bytes;
  }

  async _loadManifest(expectedSHA, signal) {
    return this._retry('Engine manifest', signal, async (url) => {
      const response = await fetch(url, {
        credentials: 'omit',
        signal: AbortSignal.any([signal, AbortSignal.timeout(SegmentedEngine.IDLE_TIMEOUT_MS)]),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      return SegmentedEngine._validateManifest(await response.json(), expectedSHA);
    });
  }

  async load(expectedSHA, signal) {
    const manifest = await this._loadManifest(expectedSHA, signal);
    const controller = new AbortController();
    const downloadSignal = AbortSignal.any([signal, controller.signal]);
    const bytes = new Uint8Array(manifest.size);
    const jobs = [];
    let next = 0;
    let offset = 0;

    for (const part of manifest.chunks) {
      jobs.push({ part, offset });
      offset += part.size;
    }

    const worker = async () => {
      while (next < jobs.length) {
        downloadSignal.throwIfAborted();
        const job = jobs[next++];
        const part = await this._loadPart(job.part, downloadSignal);
        bytes.set(part, job.offset);
      }
    };

    const workers = Array.from({ length: Math.min(SegmentedEngine.CONCURRENCY, jobs.length) }, () => worker().catch((error) => {
      controller.abort(error);
      throw error;
    }));
    const results = await Promise.allSettled(workers);

    if (controller.signal.aborted || signal.aborted) {
      const reason = signal.aborted ? signal.reason : controller.signal.reason;
      const complete = manifest.chunks.filter((part) => this._verified.has(part.sha256));
      const received = complete.reduce((total, part) => total + part.size, 0);
      throw new Error(`${reason?.message ?? reason}; verified ${complete.length}/${jobs.length} segments (${received}/${manifest.size} bytes)`, { cause: reason });
    }

    if (results.some((result) => result.status === 'rejected')) {
      throw new Error('Engine segment download failed');
    }

    if (await SegmentedEngine._digest(bytes) !== expectedSHA) {
      this._verified.clear();
      throw new Error('Sharing engine SHA-256 mismatch');
    }

    this._verified.clear();
    return bytes;
  }
}
