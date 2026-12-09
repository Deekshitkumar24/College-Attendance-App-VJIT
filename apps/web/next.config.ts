import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import type { NextConfig } from 'next';

const rootEnvPath = path.resolve(process.cwd(), '../../.env');
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const nextConfig: NextConfig = {
  transpilePackages: ['@attendpro/domain', '@attendpro/shared'],
  turbopack: {
    root: path.resolve(process.cwd(), '../..'),
  },
  experimental: {
    turbopackPluginRuntimeStrategy: 'workerThreads',
  },
};

export default nextConfig;
