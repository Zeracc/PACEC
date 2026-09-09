import type { Metadata } from 'next';

import { companyConfig } from './marketing';

export function marketingMetadata({
  title,
  description,
}: {
  title: string;
  description: string;
}): Metadata {
  const fullTitle = `${title} | ${companyConfig.brandName}`;
  return {
    title: { absolute: fullTitle },
    description,
    icons: {
      icon: '/images/brand/kavern-symbol.png',
      apple: '/images/brand/kavern-symbol.png',
    },
    openGraph: {
      type: 'website',
      locale: 'pt_BR',
      siteName: companyConfig.brandName,
      title: fullTitle,
      description,
      images: [
        {
          url: '/images/brand/kavern-brand.jpg',
          width: 2816,
          height: 1536,
          alt: 'KAVERN — Tecnologia e Inovação',
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: fullTitle,
      description,
      images: ['/images/brand/kavern-brand.jpg'],
    },
  };
}
