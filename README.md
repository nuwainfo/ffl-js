# FastFileLink JavaScript SDK

[FastFileLink (FFL)](https://github.com/nuwainfo/ffl) creates a share link that a recipient can open to download files. This project brings that capability to JavaScript applications, so a Node.js service or a browser page can share files, generated content, and streams through the same FFL engine.

**[Try the browser Playground](https://ffl-js.fastfilelink.com/)** — share a local file or folder, or stream a URL, and explore the integration examples.

## How it works

The SDK exposes JavaScript methods for starting a share, observing transfer events, and managing its lifetime. FFL Core handles the sharing protocol, transfer modes, authentication, and end-to-end encryption (E2EE).

The npm package includes `ffl.com`, an Actually Portable Executable (APE) containing the FFL engine. Both runtimes use this executable.

| Runtime | How FFL runs | Capabilities |
| --- | --- | --- |
| Node.js | Native child process | Share, download, generate recipient keys, invoke FFL CLI |
| Browser | Linux guest (virtual machine) provided by [unkernel](https://github.com/pithings/unkernel), running inside the page through WebAssembly | Share files, folders, text, bytes, and streams |

In the browser, unkernel supplies the execution environment for FFL, while the page supplies file access and network connectivity. The SDK adapts these platform-specific services to a shared API.

The package has no runtime npm dependencies. The browser runtime loads its required engine and virtual machine assets when the application prepares a client.

## Get started

### Install

For JavaScript applications consuming the npm package:

```bash
npm install @nuwainfo/ffl-js
```

Use Node.js 18 or later for the native API. Browser applications require a secure, cross-origin isolated page and WebAssembly JavaScript Promise Integration (JSPI), which lets WebAssembly suspend while asynchronous JavaScript operations finish. Chrome and Edge 137 or later are supported starting points. See [Browser integration](https://github.com/nuwainfo/ffl-js/blob/main/guides/browser.md#host-the-application) for hosting requirements.

### Share from Node.js

```js
import { share } from '@nuwainfo/ffl-js';

const session = await share('release.zip', {
  e2ee: true,
  maxDownloads: 1,
  timeoutSeconds: 1800,
});

try {
  console.log(session.link);
  await session.wait();
} finally {
  await session.close();
}
```

### Share from a browser

Import the browser entry point and provide a file selected by the user. The application can pass a `File` obtained from a file input or drag-and-drop event:

```js
import { createFFL } from '@nuwainfo/ffl-js/browser';

async function shareFile(file) {
  const ffl = await createFFL();

  try {
    const session = await ffl.share(file, {
      e2ee: true,
      maxDownloads: 1,
      timeoutSeconds: 1800,
    });

    console.log(session.link);
    await session.wait();
  } finally {
    await ffl.close();
  }
}
```

[Browser integration](https://github.com/nuwainfo/ffl-js/blob/main/guides/browser.md) covers folder access, remote media, branding, network configuration and deployment.

### Use the command line

The package also exposes the native FFL command-line interface (CLI):

```bash
npx @nuwainfo/ffl-js --version
```

Inside an application with the package installed, use `npx --no-install ffl-js --version`.

## Sharing API

Both runtimes provide the following methods:

| Method | Source |
| --- | --- |
| `share(sources, options)` | File or folder paths in Node.js; browser-accessible files and handles in a page |
| `shareText(text, options)` | UTF-8 text |
| `shareBytes(data, options)` | Binary data as a `Uint8Array` |
| `shareStream(readable, options)` | Node.js `Readable` or browser `ReadableStream`, consumed as data arrives |

Use `name` to control the recipient's filename, including the ZIP archive name when sharing multiple files. The [shared TypeScript declarations](https://github.com/nuwainfo/ffl-js/blob/main/src/ffl/base.d.ts) define the complete sharing options, including encryption, recipient authentication, receipts, transfer limits and logging. Optional-value flags accept natural JavaScript values: for example, `receipt: true` enables a receipt, and `receipt: 'me@example.com'` supplies its address.

### Share session and events

A share session represents a running FFL process and its associated link. Keep the session alive while the recipient downloads; in a browser, keep the page open as well.

- `session.link` is the URL to give the recipient.
- `session.wait()` waits for the sharing process to finish.
- `session.stop()` stops an active share; `session.close()` closes the session and releases its resources.
- `ffl.close()` on the browser client shuts down its guest and active shares.

The SDK manages temporary sources, mounts and event receivers for each session and releases them when the process ends.

FFL publishes transfer notifications as webhook events (HTTP POST requests to an event receiver). The SDK translates the integrated FFL events into a shared JavaScript event API:

```js
session.on('progress', (event) => console.log(event.data));
session.on('completed', (event) => console.log(event.name));
```

| Event name | Underlying FFL event |
| --- | --- |
| `ready` | `/share/available` |
| `started` | `/transfer/create` |
| `progress` | `/transfer/progress` |
| `completed` | `/transfer/complete` |
| `failed` | `/transfer/fail` |

Use `completed` for one notification per completed transfer. Transport-specific events such as `/download/complete` are available through `session.onRaw()` and `session.rawEvents()`. The event receiver acknowledges accepted hook POSTs with HTTP 200 and `{}`.

## Node.js API

### Download a share

```js
import { download } from '@nuwainfo/ffl-js';

const result = await download(shareURL, {
  outputPath: 'download.bin',
});

console.log(result.outputPath, result.transferMode);
```

`shareURL` is the link returned by the sender's share session. The result includes the native process result, output path and detected transfer mode.

For a cancellable download, use `startDownload()` with an `AbortSignal`. For a binary stream, use `downloadStream()`:

```js
import { downloadStream, startDownload } from '@nuwainfo/ffl-js';

const controller = new AbortController();
const transfer = await startDownload(shareURL, {
  outputPath: 'download.bin',
  signal: controller.signal,
});
await transfer.done;

const streamed = await downloadStream(shareURL);
streamed.stdout.pipe(process.stdout);
await streamed.done;
```

The download stream preserves the original binary bytes.

### Generate keys and inspect the engine

```js
import { keygen, raw, version } from '@nuwainfo/ffl-js';

const keys = await keygen('alice');
console.log(keys.publicKeyPath, keys.privateKeyPath);

console.log(await version());
const result = await raw(['download', '--help']);
```

The recipient's public key can be used to protect a share. Keep the corresponding private key secure. `raw()` exposes the underlying FFL CLI for commands and options outside the high-level API.

### Authentication and logs

For HTTP Basic Auth shares, supply `FFL_AUTH_PASSWORD` through the application's secret manager or process environment, and pass `authUser`:

```js
const session = await share('release.zip', { authUser: 'deploy' });
```

This keeps the password out of the child process command line. An explicit `authPassword` option takes precedence over the environment variable. Supply recipient credentials explicitly when downloading a protected share.

The engine logs at `WARNING` level by default. Set `logLevel` and `logFile` on `share()`, `download()` or `keygen()` to control diagnostics. `logLevel` also accepts a logging configuration JSON path; configure the file handler within that JSON when using this mode.

For the full Node.js API, see [client.d.ts](https://github.com/nuwainfo/ffl-js/blob/main/src/ffl/client.d.ts) and [session/result types](https://github.com/nuwainfo/ffl-js/blob/main/src/ffl/models.d.ts).

## Development and maintenance

The repository is the source of truth for the SDK, with TypeScript declarations alongside its JavaScript implementation. The generated binding translates operations into FFL CLI commands, while the handwritten SDK manages application-facing behavior.

Start with the [developer guide](https://github.com/nuwainfo/ffl-js/blob/main/guides/development.md) for the source layout, local Playground, test workflow and deployment. The [binding guide](https://github.com/nuwainfo/ffl-js/blob/main/binding/README.md) defines the engine update and binding generation procedure.

## License

Apache-2.0. See the [LICENSE](https://github.com/nuwainfo/ffl-js/blob/main/LICENSE) and the license notices of bundled components.
