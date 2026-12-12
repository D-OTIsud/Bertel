import type { Metadata } from 'next';
import Script from 'next/script';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@/fonts.css';
import '@/styles.css';
import '@/features/lists/oti-template.css';
import { Providers } from '@/components/Providers';

// Preload the Latin faces used by the shared shell.
const LATIN_FONT_PRELOADS = [
  '/fonts/manrope/8760c4774489e4ba-s.p.woff2',
  '/fonts/sora/3dc379dc9b5dec12-s.p.woff2',
  '/fonts/ibm-plex-mono/d3ebbfd689654d3a-s.p.woff2',
  '/fonts/ibm-plex-mono/98e207f02528a563-s.p.woff2',
];

export const metadata: Metadata = {
  title: 'Bertel | Gouvernance touristique',
  description: 'Plateforme de gestion touristique et CRM collaborative.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fr" className="app-fonts">
      <head>
        {LATIN_FONT_PRELOADS.map((href) => (
          <link key={href} rel="preload" href={href} as="font" type="font/woff2" crossOrigin="anonymous" />
        ))}
      </head>
      <body>
        <Script src="/runtime-config.js" strategy="beforeInteractive" />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
