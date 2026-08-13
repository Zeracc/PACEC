import './globals.css';

import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000',
  ),
  title: {
    default: 'PACEC',
    template: '%s | PACEC',
  },
  description: 'Automação comercial para escritórios contábeis',
  openGraph: {
    type: 'website',
    locale: 'pt_BR',
    title: 'Agentes de IA que conectam contexto, sistemas e ação.',
    description:
      'Agentes conectados às regras, documentos e sistemas da empresa para executar processos controlados.',
    images: [
      {
        url: '/og.png',
        width: 1734,
        height: 907,
        alt: 'Software house: agentes de IA que conectam contexto, sistemas e ação.',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Agentes de IA que conectam contexto, sistemas e ação.',
    description:
      'Agentes conectados às regras, documentos e sistemas da empresa para executar processos controlados.',
    images: ['/og.png'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var saved=localStorage.getItem('pacec-theme');var theme=saved==='light'||saved==='dark'?saved:(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');document.documentElement.dataset.theme=theme;document.documentElement.style.colorScheme=theme;}catch(e){}})();`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
