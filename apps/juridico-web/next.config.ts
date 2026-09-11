import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { NextConfig } from 'next';

// .env.juridico lives at the repo root, outside Next's own .env* naming
// convention, so it can't be picked up by @next/env's loadEnvConfig.
// A standalone `next build`/`next dev` invocation (not wrapped by
// `bun --env-file=.env.juridico`) needs it loaded explicitly here.
function loadJuridicoApiUrl(): string | undefined {
  if (process.env.NEXT_PUBLIC_JURIDICO_API_URL) {
    return process.env.NEXT_PUBLIC_JURIDICO_API_URL;
  }
  const envFile = resolve(__dirname, '../../.env.juridico');
  if (!existsSync(envFile)) return undefined;
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const match = /^NEXT_PUBLIC_JURIDICO_API_URL=(.*)$/.exec(line.trim());
    if (match) return match[1].trim();
  }
  return undefined;
}

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_JURIDICO_API_URL: loadJuridicoApiUrl(),
  },
  // Evita gerar AGENTS.md/CLAUDE.md sozinho a cada "next dev" (Next 16) —
  // o CLAUDE.md real do projeto já mora na raiz do monorepo.
  agentRules: false,
};

export default nextConfig;
