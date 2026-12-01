// null discovers Bore/Wisp nodes from https://fastfilelink.com/api/tunnels.
// To use a fixed candidate list instead, set e.g. ['33.fastfilelink.com'].
// All endpoints must be trusted and allow the GitHub Pages Origin.
export const PUBLIC_TUNNELS = null;

// Optional recipient branding and ICE settings, e.g. { brand: { title: 'My Studio' } }.
export const PUBLIC_CONFIGURATION = Object.freeze({});

// Pin the Playground SDK to the tested Git commit until npm 0.3.0 is published.
// The matching APE is published with the Playground, avoiding a cross-origin
// download from GitHub Raw. The content-addressed path is immutable; the SDK
// still verifies its SHA-256 before running it.
const SDK_REVISION = '57f24a204893c99f9e8f888c62402cc4369a4933';
export const PUBLIC_SDK = Object.freeze({
  url: `https://cdn.jsdelivr.net/gh/nuwainfo/ffl-js@${SDK_REVISION}/src/ffl/browser/index.js`,
  ffl: new URL('./runtime-assets/847d0fbef704dc069b41019fc21086150a5b8e194bafbbf0e25e3dd50dfcfd18/ffl.com', import.meta.url).href,
});
