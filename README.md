# FastFileLink JavaScript SDK

JavaScript binding and SDK for [FastFileLink (FFL)](https://github.com/nuwainfo/ffl), for Node.js and the browser.

**Turn any file, folder, or stream your application can read into a shareable HTTPS link, with direct peer-to-peer (P2P) delivery.** Share data from where it lives, without first uploading it to cloud storage. Recipients can open the link in a compatible browser or use an FFL client, with HTTP(S) delivery available to standard HTTP clients where the share settings permit.

**[Try the browser Playground](https://ffl-js.fastfilelink.com/)** — share files, folders or streams over WebRTC directly from your browser.

## How it works

The SDK exposes JavaScript methods for starting a share, observing transfer events, and managing its lifetime. FFL Core handles the sharing protocol, transfer modes, authentication, and end-to-end encryption (E2EE).

| Runtime | Capabilities |
| --- | --- |
| Node.js | Share and download through native TCP/QUIC P2P between compatible FFL peers or WebRTC; generate recipient keys and invoke the FFL CLI. |
| Browser | Share files, folders, text, bytes and streams using the browser's own WebRTC connection, including transfers to native FFL clients. |

FFL negotiates the transfer path automatically. Direct P2P carries the file data from sender to recipient without a relay carrying the payload. Relay fallback is available when peers cannot connect directly.

Both runtimes use the bundled `ffl.com`, an Actually Portable Executable (APE) containing the FFL engine. Node.js runs it as a child process; the browser runs it in a WebAssembly-based Linux guest provided by [unkernel](https://github.com/pithings/unkernel). The SDK adapts platform-specific services to a shared API.

The package has no runtime npm dependencies. The browser runtime loads its required engine and virtual machine assets when the application prepares a client. The pinned Alpine system image is bundled with the package and SHA-256 verified, avoiding a dependency on the upstream image mirror.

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

<a id="browser"></a>

### Share from a browser

**Embed WebRTC P2P file sharing in your web application.** A video editor can share its generated video, a local-first application can share its files, and any page can share an accessible `ReadableStream`. The SDK creates the HTTPS download link and handles the WebRTC connection negotiation and recipient download page. With direct WebRTC, file bytes travel straight from the sending page to the recipient, saving server bandwidth and avoiding a cloud-storage upload. Recipients using a compatible browser need no additional SDK or installation.

Import the browser entry point and provide a `File` obtained from a file input or drag-and-drop event:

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
