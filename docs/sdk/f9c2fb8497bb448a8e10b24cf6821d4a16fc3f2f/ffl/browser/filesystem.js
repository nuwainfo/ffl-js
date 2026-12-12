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

// Read-only unkernel file systems (the SDK's Fs interface) over data the page
// already holds: Files, Blobs, FileSystemFileHandles and
// FileSystemDirectoryHandles. Data is read on demand; nothing is copied into
// the guest.

// An answer to the guest with the errno named by `code`.
export class GuestFsError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = 'GuestFsError';
    this.code = code;
  }
}

class GuestPath {
  static _DOM_ERROR_CODES = new Map([
    ['NotFoundError', 'ENOENT'],
    ['TypeMismatchError', 'ENOTDIR'],
    ['NotAllowedError', 'EACCES'],
    ['SecurityError', 'EACCES'],
    ['NotReadableError', 'ESTALE'],
    ['AbortError', 'ECANCELED'],
  ]);

  static isValidName(name) {
    return typeof name === 'string'
      && name.length > 0
      && name !== '.'
      && name !== '..'
      && !name.includes('/')
      && !name.includes('\u0000');
  }

  static parts(path) {
    if (typeof path !== 'string' || !path.startsWith('/')) {
      throw new GuestFsError('EINVAL');
    }

    const parts = path.split('/').filter(Boolean);
    if (!parts.every(GuestPath.isValidName)) {
      throw new GuestFsError('EACCES');
    }

    return parts;
  }

  static requireRead(flags) {
    if (flags?.write || flags?.truncate || flags?.append) {
      throw new GuestFsError('EROFS');
    }
  }

  static toGuestError(error) {
    if (typeof error?.code === 'string') {
      return error;
    }

    return new GuestFsError(
      GuestPath._DOM_ERROR_CODES.get(error?.name) ?? 'EIO',
      error?.message,
    );
  }
}

class BlobFile {
  static directoryAttributes() {
    return { type: 'dir', mode: 0o555 };
  }

  static fileAttributes(blob, mode) {
    return { type: 'file', mode, size: blob.size, mtimeMs: blob.lastModified ?? 0 };
  }

  constructor(blob, mode = 0o444) {
    this._blob = blob;
    this._mode = mode;
  }

  getattr() {
    return BlobFile.fileAttributes(this._blob, this._mode);
  }

  async read(offset, length) {
    if (
      !Number.isSafeInteger(offset)
      || offset < 0
      || !Number.isSafeInteger(length)
      || length < 0
    ) {
      throw new GuestFsError('EINVAL');
    }

    try {
      return new Uint8Array(await this._blob.slice(offset, offset + length).arrayBuffer());
    } catch (error) {
      throw GuestPath.toGuestError(error);
    }
  }
}

class DirectoryHandleFs {
  constructor(root) {
    this._root = root;
  }

  // The File System Access API has no lookup for "any kind": asking for a
  // directory and getting TypeMismatchError is how it says the entry is a file.
  async _child(directory, name) {
    try {
      return await directory.getDirectoryHandle(name);
    } catch (error) {
      if (error.name !== 'TypeMismatchError' && error.name !== 'NotFoundError') {
        throw error;
      }
    }

    return directory.getFileHandle(name);
  }

  async _lookup(parts) {
    let handle = this._root;

    try {
      for (const part of parts) {
        if (handle.kind !== 'directory') {
          throw new GuestFsError('ENOTDIR');
        }

        handle = await this._child(handle, part);
      }
    } catch (error) {
      throw GuestPath.toGuestError(error);
    }

    return handle;
  }

  async _file(handle) {
    try {
      return await handle.getFile();
    } catch (error) {
      throw GuestPath.toGuestError(error);
    }
  }

  async getattr(parts) {
    const handle = await this._lookup(parts);
    return handle.kind === 'directory'
      ? BlobFile.directoryAttributes()
      : BlobFile.fileAttributes(await this._file(handle), 0o444);
  }

  async readdir(parts) {
    const handle = await this._lookup(parts);
    if (handle.kind !== 'directory') {
      throw new GuestFsError('ENOTDIR');
    }

    const entries = [];

    try {
      for await (const [name, entry] of handle.entries()) {
        if (GuestPath.isValidName(name)) {
          entries.push({ name, type: entry.kind === 'directory' ? 'dir' : 'file' });
        }
      }
    } catch (error) {
      throw GuestPath.toGuestError(error);
    }

    return entries;
  }

  async open(parts) {
    const handle = await this._lookup(parts);
    if (handle.kind !== 'file') {
      throw new GuestFsError('EISDIR');
    }

    return new BlobFile(await this._file(handle));
  }
}

// One directory whose top-level entries are the shared sources. A File keeps
// its name; a FileList from <input webkitdirectory> keeps its relative paths;
// a directory handle is served on demand under its own name.
export class SourceTreeFs {
  static _isFileHandle(source) {
    return typeof FileSystemFileHandle !== 'undefined' && source instanceof FileSystemFileHandle;
  }

  static _isDirectoryHandle(source) {
    return typeof FileSystemDirectoryHandle !== 'undefined'
      && source instanceof FileSystemDirectoryHandle;
  }

  static async _resolve(source, fallbackName) {
    if (SourceTreeFs._isFileHandle(source)) {
      return { file: await source.getFile(), relativePath: null };
    }

    if (SourceTreeFs._isDirectoryHandle(source)) {
      return { directory: source };
    }

    if (source instanceof File) {
      return { file: source, relativePath: source.webkitRelativePath || null };
    }

    if (source instanceof Blob) {
      if (fallbackName === null) {
        throw new TypeError('A Blob source needs the name option');
      }

      return { file: new File([source], fallbackName), relativePath: null };
    }

    throw new TypeError(
      'Browser share sources must be File, Blob, FileSystemFileHandle or FileSystemDirectoryHandle',
    );
  }

  static _sourceList(sources) {
    if (typeof FileList !== 'undefined' && sources instanceof FileList) {
      return [...sources];
    }

    return Array.isArray(sources) ? sources : [sources];
  }

  static async create(sources, { fallbackName = null, mode = 0o444 } = {}) {
    const sourceList = SourceTreeFs._sourceList(sources);
    if (sourceList.length === 0) {
      throw new TypeError('At least one share source is required');
    }

    const tree = new SourceTreeFs(mode);
    const singleSourceName = sourceList.length === 1 ? fallbackName : null;

    for (const source of sourceList) {
      tree._add(await SourceTreeFs._resolve(source, singleSourceName));
    }

    return tree;
  }

  constructor(mode) {
    this._mode = mode;
    this._root = { children: new Map() };
  }

  get names() {
    return [...this._root.children.keys()];
  }

  _insert(names, leaf) {
    if (!names.every(GuestPath.isValidName)) {
      throw new TypeError(`Invalid share source name: ${names.join('/')}`);
    }

    let node = this._root;

    for (const name of names.slice(0, -1)) {
      if (!node.children.has(name)) {
        node.children.set(name, { children: new Map() });
      }

      node = node.children.get(name);
      if (node.children === undefined) {
        throw new TypeError(`Share source ${names.join('/')} collides with a file`);
      }
    }

    const leafName = names.at(-1);
    if (node.children.has(leafName)) {
      throw new TypeError(`Duplicate share source name: ${names.join('/')}`);
    }

    node.children.set(leafName, leaf);
  }

  _add(resolved) {
    if (resolved.directory !== undefined) {
      this._insert(
        [resolved.directory.name],
        { handleFs: new DirectoryHandleFs(resolved.directory) },
      );
      return;
    }

    const path = resolved.relativePath ?? resolved.file.name;
    this._insert(path.split('/'), { file: resolved.file });
  }

  // The tree node for `path`, and the rest of the path when it leads into a
  // directory handle.
  _locate(path) {
    const parts = GuestPath.parts(path);
    let node = this._root;

    for (const [index, part] of parts.entries()) {
      if (node.handleFs !== undefined) {
        return { node, rest: parts.slice(index) };
      }

      if (node.children === undefined) {
        throw new GuestFsError('ENOTDIR');
      }

      node = node.children.get(part);
      if (node === undefined) {
        throw new GuestFsError('ENOENT');
      }
    }

    return { node, rest: [] };
  }

  async getattr(path) {
    const { node, rest } = this._locate(path);
    if (node.handleFs !== undefined) {
      return node.handleFs.getattr(rest);
    }

    return node.children === undefined
      ? BlobFile.fileAttributes(node.file, this._mode)
      : BlobFile.directoryAttributes();
  }

  async readdir(path) {
    const { node, rest } = this._locate(path);
    if (node.handleFs !== undefined) {
      return node.handleFs.readdir(rest);
    }

    if (node.children === undefined) {
      throw new GuestFsError('ENOTDIR');
    }

    return [...node.children].map(([name, child]) => ({
      name,
      type: child.file === undefined ? 'dir' : 'file',
    }));
  }

  async open(path, flags) {
    GuestPath.requireRead(flags);

    const { node, rest } = this._locate(path);
    if (node.handleFs !== undefined) {
      return node.handleFs.open(rest);
    }

    if (node.file === undefined) {
      throw new GuestFsError('EISDIR');
    }

    return new BlobFile(node.file, this._mode);
  }
}
