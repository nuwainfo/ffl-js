// null discovers Bore/Wisp nodes from https://fastfilelink.com/api/tunnels.
// To use a fixed candidate list instead, set e.g. ['33.fastfilelink.com'].
// All endpoints must be trusted and allow the GitHub Pages Origin.
export const PUBLIC_TUNNELS = null;

// Optional native FFL JSON configuration, e.g. { 'brand.json': { title: 'My Studio' } }.
export const PUBLIC_CONFIGURATION = Object.freeze({});

// Pin the Playground SDK to the tested Git commit until npm 0.3.0 is published.
// GitHub-backed jsDelivr has a 20 MB per-file limit; serve the matching APE
// from raw GitHub and let BrowserAssets verify its SHA-256.
const SDK_REVISION = '2a838089d3098afde6e18c5cf304a198e39277f4';
export const PUBLIC_SDK = Object.freeze({
  url: `https://cdn.jsdelivr.net/gh/nuwainfo/ffl-js@${SDK_REVISION}/src/ffl/browser/index.js`,
  ffl: `https://raw.githubusercontent.com/nuwainfo/ffl-js/${SDK_REVISION}/src/ffl/bin/ffl.com`,
});
