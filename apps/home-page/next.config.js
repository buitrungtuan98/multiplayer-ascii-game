const path = require('path');

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Standalone output = a self-contained server.js the Dockerfile can copy
  // (ROADMAP 1.8: the home image finally has a build definition).
  output: 'standalone',
  // Monorepo: trace files from the workspace root so workspace deps are bundled.
  experimental: {
    outputFileTracingRoot: path.join(__dirname, '../../'),
  },
};

module.exports = nextConfig;
