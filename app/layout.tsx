import './globals.css';

import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { marketingMetadata } from '../src/config/marketing-metadata';

export const metadata: Metadata = {
  ...marketingMetadata({
    title: 'Tecnologia e Inovação',
    description: 'Criamos sites, sistemas e automações para empresas.',
  }),
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3002',
  ),
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
