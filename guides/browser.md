# Browser integration

[Project overview](../README.md) · [Developer guide](development.md)

The browser SDK lets a web application publish an HTTPS share link for files, folders and streams it can read, with WebRTC P2P delivery to a compatible browser or FFL client. The SDK manages connection negotiation and the recipient download page. See the [browser quick start](../README.md#share-from-a-browser) for the basic session lifecycle.

## Runtime and network architecture

```mermaid
flowchart LR
  A[Web application] --> B[Browser SDK]
  B --> C[unkernel Linux guest]
  C --> D[FFL Core]
  C -. guest network .-> G[Wisp proxy]
  G -. TCP .-> E[Bore tunnel]
  E -. HTTPS link and signaling .-> F[Recipient]
  E -. HTTP fallback data .-> F
  D --> H[Browser addon]
  H --> I[Browser WebRTC]
  I == Direct P2P file data ==> F
  I -. TURN relay .-> F
```

- **Bore** exposes FFL's share server through a public tunnel for the download page and connection negotiation. It also carries file data during HTTP relay fallback.
- **Wisp** is a WebSocket-based proxy protocol that provides outbound network connections for the Linux guest.
- **WebRTC** is the browser's real-time peer-to-peer communication technology. The SDK uses the page's `RTCPeerConnection` to send file data directly, bypassing Bore and Wisp on a direct WebRTC path. TURN (a relay service for WebRTC) and HTTP relay are available when direct connectivity is unavailable.

The SDK discovers a matching Bore/Wisp pair automatically. The Browser addon delegates WebRTC operations to JavaScript in the host page; FFL Core continues to own the sharing and transfer logic. Implementation boundaries are described in the [developer guide](development.md#browser-backend-boundary).

## Host the application

Serve the SDK modules and their package assets, including the bundled `ffl.com`, `addons/Browser.py`, and `browser/runtime-assets/unkernel/0.2.0-261128-df6d726/alpine.erofs`. Configure the bundler to preserve these assets and their relative URLs.

Use HTTPS (localhost is suitable for development), and configure these response headers on the application page to enable cross-origin isolation:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Verify `crossOriginIsolated` and WebAssembly JSPI support before starting the client. The [Playground deployment](development.md#playground-deployment) provides an example of hosting on a static site.

## Share files, folders and streams

The application obtains permission to read files through its own UI. Supported sources include `File`, `FileList`, a `Blob` with a filename, and File System Access API handles (`FileSystemFileHandle`, `FileSystemDirectoryHandle`), including handles from the origin private file system (OPFS).

To share a folder, call the picker from a user gesture in a browser that supports it:

```js
const directory = await showDirectoryPicker({ mode: 'read' });
const session = await ffl.share(directory, { e2ee: true });
console.log(session.link);
```

A directory `FileList` from an input with `webkitdirectory` preserves relative file paths. The guest reads files on demand through read-only mounts, keeping the original data in the browser's storage.

### Stream a remote URL

Use `shareStream()` with a `ReadableStream` to share bytes as they arrive. A direct file can be read with the browser's `fetch()`. For playlists, use the [RemoteSource example helper](../examples/browser/remote_source.js):

```js
import { RemoteSource } from './remote_source.js';

const source = await RemoteSource.open('https://media.example/show/master.m3u8');
const session = await ffl.shareStream(source.stream, {
  name: source.name,
  e2ee: true,
});
```

Here `ffl` is an active browser client. Follow the [share session lifecycle](../README.md#share-session-and-events) when managing these shares.

HLS (HTTP Live Streaming) playlists describe media segments; the helper joins finished, unencrypted, whole-segment playlists into a single file. It also supports plain M3U lists. Master playlists select the highest-bandwidth variant, and fragmented MP4 playlists prepend their initialization segment (`EXT-X-MAP`).

Every remote playlist, initialization segment and media segment must permit cross-origin resource sharing (CORS) from the application origin. The browser reads the source directly using anonymous fetch requests; the source server controls this permission. For a known-good small test, use the Playground's sample M3U; its public Big Buck Bunny sample exercises an external HLS source.

## Customize the recipient experience

Pass configuration when preparing the browser client:

```js
const ffl = await createFFL({
  configuration: {
    brand: {
      title: 'My Studio',
      whiteLabelName: 'My Studio',
      headerColor: '#172554',
      headerTextColor: '#ffffff',
      enhanceTextColor: '#2563eb',
    },
    ice: {
      servers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
    },
  },
});
```

`brand` controls the recipient download page; see the [FFL branding reference](https://github.com/nuwainfo/ffl/wiki/White-label-Configuration). ICE (Interactive Connectivity Establishment) discovers possible WebRTC connection paths. `ice.servers` accepts STUN servers, which help discover network addresses, and TURN servers, which relay traffic. Server entries support optional usernames and credentials.

Both categories are optional and isolated per client. FFL Core addon and account requirements apply. Use short-lived credentials in browser applications; long-lived secrets belong on a trusted backend. The [BrowserConfiguration type](../src/ffl/browser/index.d.ts) defines the supported configuration.

## Network configuration

The standard application calls `createFFL()` with automatic relay discovery. For specialized deployments, choose one connection strategy:

| Option | Purpose |
| --- | --- |
| `tunnelsAPI` | Use a trusted discovery API |
| `tunnels` | Supply Bore domains or explicit `{ domain, wisp }` pairs |
| `wisp`, optionally with `tunnel` | Use an explicit Wisp endpoint; the optional tunnel selects its paired Bore domain |

```js
const ffl = await createFFL({ tunnels: ['33.fastfilelink.com'] });
console.log(ffl.relay);
```

The discovery endpoint and selection implementation are defined in [RelaySelection](../src/ffl/browser/relay_selection.js). A discovery response contains an array or `{ tunnels: [...] }` of records with `domain`, `type: 'bore'` and an optional `wisp` URL. The API must support CORS. A canonical Wisp URL uses `wss://wisp.<domain>/`.

The SDK races valid Wisp v1 handshakes and chooses the first ready pair before booting the guest. The measured latency is connection readiness, rather than a file-throughput benchmark. The selected relay remains fixed for that guest. Discovery and probe failures surface to the caller.

Production Wisp endpoints must be trusted, use secure WebSockets, allow the application's origin, and restrict outbound destinations to their intended services. A general-purpose Wisp is available for development. Paired Bore/Wisp configurations use the default FFL tunnel preference.

### Observe transport and connectivity

```js
ffl.onTransport(({ transport, bytesSent }) => {
  console.log(transport, bytesSent);
});
ffl.onConnectionState((state) => console.log(state));
```

`onTransport()` reports the WebRTC route, such as `WebRTC (direct)` or `WebRTC (TURN)`. Use the share option `forceRelay: true` to select HTTP relay transfer. `connectionState` and `onConnectionState()` report guest network transport status; both subscription methods return an unsubscribe function.

A guest transport reconnection and a valid share URL are separate conditions. Keep the sharing page in the foreground, especially on mobile browsers where background tabs and locked screens can suspend network activity. After a connection interruption, verify the share link before presenting it again.

### Runtime assets

The pinned runtime versions, download URLs and SHA-256 checksums are defined in [BrowserAssets.DEFAULTS](../src/ffl/browser/assets.js). The [BrowserFFLOptions type](../src/ffl/browser/index.d.ts) documents overrides for the unkernel module, kernel, Alpine Linux image, FFL executable, guest memory and cancellation.

Since v0.3.2, the SDK ships the pinned Alpine image (4,046,848 bytes) as a package asset and checks its SHA-256 before boot. It no longer uses `mirror.unkernel.dev` for the default image. Preserve the image's relative URL when serving or bundling the package. Its upstream release and provenance are recorded in [UPSTREAM.md](../src/ffl/browser/runtime-assets/unkernel/UPSTREAM.md).

Use hash-verified URL descriptors for custom binary assets. The SDK also accepts caller-provided bytes or blobs, and a loaded SDK module.

## Troubleshooting

Use the Playground's Runtime log and copyable diagnostic report to locate the failing stage. The report includes guest process output, transfer events, page visibility, browser capabilities and network status. Review it for sensitive URLs, filenames and other data before sharing; logs remain in the tab.

| Symptom | Check |
| --- | --- |
| Browser compatibility failure | Secure context, JSPI and cross-origin isolation |
| Remote URL fetch failure | Source CORS policy, redirects, TLS and browser network/protection settings |
| Relay discovery failure | Discovery API response, CORS and Wisp endpoint availability |
| Share interrupted after backgrounding | Return to the foreground; stop and create a fresh share when the previous link cannot be verified |

A browser fetch exception can have several causes; inspect the browser's network console to confirm whether CORS is responsible.
