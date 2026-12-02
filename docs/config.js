// null discovers Bore/Wisp nodes from https://fastfilelink.com/api/tunnels.
// To use a fixed candidate list instead, set e.g. ['33.fastfilelink.com'].
// All endpoints must be trusted and allow the deployed application origin (https://ffl-js.fastfilelink.com).
export const PUBLIC_TUNNELS = null;

// Optional recipient branding and ICE settings, e.g. { brand: { title: 'My Studio' } }.
export const PUBLIC_CONFIGURATION = Object.freeze({});

// Pin the Playground SDK to the tested Git commit for reproducible deployments.
// The matching APE is published with the Playground, avoiding a cross-origin
// download from GitHub Raw. The content-addressed path is immutable; the SDK
// still verifies its SHA-256 before running it.
const SDK_REVISION = '39a763ff29280061e91714005ff0449fbf686ec5';
const ENGINE_REVISION = '39a763ff29280061e91714005ff0449fbf686ec5';
const ENGINE_DIRECTORY = 'runtime-assets/1de780e5cc6827366a6cf13cb8acdad4711d3ccedb09bd1580b03dae344e0fde/';
export const PUBLIC_SDK = Object.freeze({
  url: new URL(`./sdk/${SDK_REVISION}/ffl/browser/index.js`, import.meta.url).href,
  ffl: new URL(`${ENGINE_DIRECTORY}ffl.com`, import.meta.url).href,
  engineManifests: Object.freeze([
    new URL(`${ENGINE_DIRECTORY}manifest.json`, import.meta.url).href,
    `https://cdn.jsdelivr.net/gh/nuwainfo/ffl-js@${ENGINE_REVISION}/docs/${ENGINE_DIRECTORY}manifest.json`,
  ]),
});
