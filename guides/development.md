# Developer guide

[Project overview](../README.md) · [Browser integration](browser.md)

This guide describes how to develop, test, and deploy the JavaScript SDK. Use the repository as the source of truth and generate distributable artifacts from it.

## Source layout and ownership

| Path | Responsibility |
| --- | --- |
| [`src/ffl/base.js`](../src/ffl/base.js), [`models.js`](../src/ffl/models.js), [`events.js`](../src/ffl/events.js) | Shared sharing behavior, sessions, results and event handling |
| [`src/ffl/client.js`](../src/ffl/client.js), [`node/`](../src/ffl/node/) | Native Node.js integration, including download and key generation |
| [`src/ffl/browser/`](../src/ffl/browser/) | Guest preparation, browser sources, networking and WebRTC bridge |
| [`binding/`](../binding/) | CLI contract and generated-binding workflow |
| [`examples/browser/`](../examples/browser/) | Browser integration examples |
| [`docs/`](../docs/) | Public Playground application and its deployment assets |
| [`tests/`](../tests/) | Automated usage scenarios and regression tests |
| [`scripts/`](../scripts/) | Local server, generation and packaging commands |

The shared client defines the application-facing share lifecycle. Platform implementations provide source access, process hosting, event channels and streams. The generated binding implements the CLI operation grammar and is maintained through the [binding workflow](../binding/README.md).

### Browser backend boundary

FFL Core defines the common `RTCSenderPeer` interface and resolves a sender class by its fully qualified path. Native execution uses Core's default implementation.

The browser SDK owns both ends of its WebRTC bridge: [Browser.py](../src/ffl/browser/addons/Browser.py) implements the guest sender peer, and [rtc_bridge.js](../src/ffl/browser/rtc_bridge.js) drives the host page's WebRTC connection. The bridge exchanges messages over vsock, a socket channel between the guest and its host.

During preparation, [GuestConfiguration](../src/ffl/browser/configuration.js) installs the Browser addon beside `addons.json` in the isolated FFL storage directory, along with any application configuration. [FFLGuest](../src/ffl/browser/guest.js) selects the addon using `FFL_WEBRTC_SENDER_BACKEND_PATH=addons.Browser.BrowserRTCPeer` and supplies a session bridge token.

Keep Browser-specific protocol and provisioning in ffl-js. Core owns the shared sender interface and transfer policy. Update the engine when that common interface changes; otherwise the two bridge ends can evolve together in this repository.

## Local development

Use Node.js 22 for development and CI. From the repository root:

```bash
npm ci
node scripts/serve.js
```

Open [http://localhost:8080/docs/?sdk=local](http://localhost:8080/docs/?sdk=local) in a [supported browser](browser.md#host-the-application). The local server supplies the required isolation headers. The local SDK mode uses the current source and bundled engine. Open [http://localhost:8080/docs/](http://localhost:8080/docs/) to exercise the pinned public SDK and deployment assets.

## Test and package

Run the tests from the repository root:

```bash
npm test
npm run test:types
npm run test:packaging
npm run test:real
```

These suites cover the public API, TypeScript declarations, an installed npm package, and native FFL operations with actual files and downloads.

For the full browser suite, use a supported Chrome or Edge executable. Set `FFL_TEST_BROWSER` when the browser is outside the standard installation paths, and configure the live relay scenarios:

```bash
export FFL_TEST_TUNNELS='["33.fastfilelink.com"]'
export FFL_TEST_TUNNELS_API='https://fastfilelink.com/api/tunnels'
npm run test:browser
```

PowerShell:

```powershell
$env:FFL_TEST_TUNNELS = '["33.fastfilelink.com"]'
$env:FFL_TEST_TUNNELS_API = 'https://fastfilelink.com/api/tunnels'
npm run test:browser
```

The suite runs a real headless browser with unkernel and checks downloaded bytes using the Node.js receiver. Relay selection tests also exercise real HTTP/WebSocket connections with controlled handshakes. Live paired-relay tests require the corresponding environment settings; browser scenarios require a browser executable. Review skipped tests before accepting a release.

For WebRTC changes, require an actual WebRTC transfer in addition to matching content, as HTTP fallback can otherwise mask a broken WebRTC backend. The [CI workflow](../.github/workflows/browser-tests.yml) defines the automated release checks.

Build an installable npm package with:

```bash
npm pack
```

Install the resulting archive in a consumer project for local integration testing.

### Native WSL2 troubleshooting

`TLSError([0x6300])` can occur when WSL routes the portable `.com` executable through Windows interop. To run the executable under Linux, disable this interop handler for the WSL session and restart the session:

```bash
sudo sh -c 'echo -1 > /proc/sys/fs/binfmt_misc/WSLInterop'
```

This changes WSL executable handling system-wide for that session; use it only when diagnosing this condition.

## Playground deployment

The public application is hosted on GitHub Pages at the [official Playground URL](../README.md). GitHub Pages serves `main:/docs`; [docs/CNAME](../docs/CNAME) defines the custom domain, with a DNS-only CNAME pointing to `nuwainfo.github.io`. Enable HTTPS in the repository's Pages settings.

[docs/config.js](../docs/config.js) is the deployment configuration: `PUBLIC_TUNNELS` selects the relay candidates (automatic discovery by default), `PUBLIC_CONFIGURATION` supplies recipient branding and ICE configuration, and `PUBLIC_SDK` identifies the published SDK and engine assets. The [scoped service worker](../docs/coi-sw.js) supplies the navigation isolation headers and the page reloads once to activate it.

During an active share, the Playground requests a screen wake lock to prevent automatic screen sleep, reacquires it when the page becomes visible, and releases it on stop or exit. Sharing remains available when the browser declines the request. Background execution still depends on browser and operating system policy.

The Playground prepares runtime assets ahead of sharing without starting an idle guest; data-saver browsers defer preparation. Its engine loader fetches content-addressed segments with independent retries and verifies their hashes and the assembled executable. The pinned CDN mirror provides an alternate source. The connection recovery component distinguishes guest connectivity from link availability: it withholds interrupted links, verifies with a non-downloading HEAD request when visible, and starts a fresh guest for the next share after an interruption. Successful verification requires a readable FFL response header under CORS.

### Publish a new SDK or engine revision

1. Update the SDK source. For a new `ffl.com`, follow the [binding guide](../binding/README.md) first, then generate the engine segments and copy the full executable into the same content-addressed directory (the standalone example uses the complete executable):

   ```bash
   node scripts/prepare-playground-engine.js
   ```

   The script derives the destination from the engine SHA-256. Copy `src/ffl/bin/ffl.com` to `docs/runtime-assets/<sha256>/ffl.com`.

2. Commit the SDK source and new engine assets. Use the immutable commit containing the SDK source as `SDK_REVISION` in `docs/config.js`. For an engine update, set `ENGINE_REVISION` to the commit containing the generated engine segments and `ENGINE_DIRECTORY` to the new content-addressed path.
3. Generate and verify the public SDK copy:

   ```bash
   node scripts/prepare-playground-sdk.js
   node scripts/prepare-playground-sdk.js --check
   ```

4. Commit the generated files and configuration, run the automated checks, merge to `main`, and verify the GitHub Pages deployment and a real share/download on the public site.

The published SDK copy includes its Browser addon and pinned Alpine system image (plus upstream provenance). Keep the source and published copy byte-identical through the generator, and use immutable asset paths so a browser cannot mix engine versions.
