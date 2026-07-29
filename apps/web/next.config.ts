import { resolve } from 'node:path';

import { loadEnvConfig } from '@next/env';
import type { NextConfig } from 'next';

const rootEnvironment = loadEnvConfig(
  resolve(__dirname, '../..'),
  false,
  console,
  true,
);

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_API_URL: rootEnvironment.combinedEnv.NEXT_PUBLIC_API_URL,
  },
  transpilePackages: ['@pacec/config', '@pacec/ui'],
};

export default nextConfig;
