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

// Turns a URL into one byte stream for shareStream(): a direct file streams
// its body; an HLS (.m3u8) or M3U (.m3u) playlist streams its segments one
// after another as they are fetched. The server must allow CORS.
//
// Supported playlists: a finished (VOD) media playlist, a master playlist
// (the highest-bandwidth variant is used), fMP4 playlists with EXT-X-MAP, and
// plain M3U lists of files. Encrypted, byte-range and live playlists are
// rejected, because joining their segments would not give a playable file.
export class RemoteSource {
  static PLAYLIST_CONTENT_TYPES = ['mpegurl', 'x-mpegurl', 'vnd.apple.mpegurl'];

  static async _fetch(url, signal) {
    let response;

    try {
      response = await fetch(url, { credentials: 'omit', signal });
    } catch (error) {
      throw new Error(
        `Could not fetch ${url}: ${error.message}. The server must allow CORS from this page.`,
        { cause: error },
      );
    }

    if (!response.ok) {
      throw new Error(`Could not fetch ${url}: HTTP ${response.status}`);
    }

    return response;
  }

  static _isPlaylist(url, response) {
    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (RemoteSource.PLAYLIST_CONTENT_TYPES.some((type) => contentType.includes(type))) {
      return true;
    }

    return /\.m3u8?$/i.test(url.pathname);
  }

  static _fileName(url, fallback) {
    const name = decodeURIComponent(url.pathname.split('/').pop() ?? '');
    return name.length > 0 ? name : fallback;
  }

  static _attribute(line, name) {
    const match = new RegExp(`${name}=("([^"]*)"|[^,]*)`).exec(line);
    if (match === null) {
      return null;
    }

    return match[2] ?? match[1];
  }

  static _highestBandwidthVariant(lines, baseURL) {
    let best = null;

    for (const [index, line] of lines.entries()) {
      if (!line.startsWith('#EXT-X-STREAM-INF')) {
        continue;
      }

      const bandwidth = Number(RemoteSource._attribute(line, 'BANDWIDTH') ?? 0);
      const uri = lines.slice(index + 1).find((next) => !next.startsWith('#'));
      if (uri !== undefined && (best === null || bandwidth > best.bandwidth)) {
        best = { bandwidth, url: new URL(uri, baseURL) };
      }
    }

    if (best === null) {
      throw new Error('The master playlist lists no variant streams');
    }

    return best.url;
  }

  static _assertJoinable(lines) {
    const encrypted = lines.find(
      (line) => line.startsWith('#EXT-X-KEY') && RemoteSource._attribute(line, 'METHOD') !== 'NONE',
    );
    if (encrypted !== undefined) {
      throw new Error('Encrypted HLS playlists cannot be shared as one file');
    }

    if (lines.some((line) => line.startsWith('#EXT-X-BYTERANGE'))) {
      throw new Error('HLS playlists with byte ranges are not supported');
    }

    const isHLS = lines.some((line) => line.startsWith('#EXT-X-TARGETDURATION'));
    if (isHLS && !lines.includes('#EXT-X-ENDLIST')) {
      throw new Error('Live HLS playlists have no end; share a finished (VOD) playlist');
    }
  }

  // The playlist's segment URLs in play order, the init segment first.
  static async _segments(playlistURL, text, signal) {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

    if (lines.some((line) => line.startsWith('#EXT-X-STREAM-INF'))) {
      const variantURL = RemoteSource._highestBandwidthVariant(lines, playlistURL);
      const variant = await RemoteSource._fetch(variantURL, signal);
      return RemoteSource._segments(variantURL, await variant.text(), signal);
    }

    RemoteSource._assertJoinable(lines);

    const segments = lines
      .filter((line) => !line.startsWith('#'))
      .map((line) => new URL(line, playlistURL));
    const map = lines.find((line) => line.startsWith('#EXT-X-MAP'));
    if (map !== undefined) {
      segments.unshift(new URL(RemoteSource._attribute(map, 'URI'), playlistURL));
    }

    if (segments.length === 0) {
      throw new Error('The playlist lists no segments');
    }

    return { segments, initialized: map !== undefined };
  }

  static _segmentStream(segments, signal, onSegment) {
    let index = 0;
    let reader = null;

    return new ReadableStream({
      async pull(controller) {
        while (true) {
          if (reader === null) {
            if (index === segments.length) {
              controller.close();
              return;
            }

            onSegment(index, segments.length);
            reader = (await RemoteSource._fetch(segments[index], signal)).body.getReader();
            index += 1;
          }

          const { value, done } = await reader.read();
          if (!done) {
            controller.enqueue(value);
            return;
          }

          reader = null;
        }
      },
      async cancel(reason) {
        await reader?.cancel(reason);
      },
    });
  }

  // Resolves to { name, stream, segmentCount }; segmentCount is null for a
  // direct file. `onSegment(index, total)` reports playlist progress.
  static async open(address, { signal = null, onSegment = () => {} } = {}) {
    const url = new URL(address, globalThis.location?.href);
    const response = await RemoteSource._fetch(url, signal);

    if (!RemoteSource._isPlaylist(url, response)) {
      return {
        name: RemoteSource._fileName(url, 'download.bin'),
        stream: response.body,
        segmentCount: null,
      };
    }

    const { segments, initialized } = await RemoteSource._segments(
      url,
      await response.text(),
      signal,
    );
    const extension = initialized
      ? '.mp4'
      : (/\.[a-z0-9]+$/i.exec(segments[0].pathname)?.[0] ?? '.ts');
    const baseName = RemoteSource._fileName(url, 'stream').replace(/\.m3u8?$/i, '');

    return {
      name: `${baseName}${extension}`,
      stream: RemoteSource._segmentStream(segments, signal, onSegment),
      segmentCount: segments.length,
    };
  }
}
