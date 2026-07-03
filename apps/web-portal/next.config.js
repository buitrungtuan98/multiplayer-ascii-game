const path = require('path');

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Standalone output = a self-contained server.js the Dockerfile can copy.
  output: 'standalone',
  // Behind the shared nginx gateway the portal coexists with home-app on one
  // origin: pages keep their paths (/lobby, /play) but assets are namespaced so
  // they cannot collide with home's /_next. Must match Topology.web.portal
  // .assetPrefix (packages/game-configs/src/topology.ts) — nginx strips it.
  assetPrefix: process.env.NODE_ENV === 'production' ? '/portal-assets' : undefined,
  // Monorepo: trace files from the workspace root so workspace deps are bundled.
  experimental: {
    outputFileTracingRoot: path.join(__dirname, '../../'),
  },
};

module.exports = nextConfig;
