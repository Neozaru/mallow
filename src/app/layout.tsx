import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import '@rainbow-me/rainbowkit/styles.css';
import { connection } from 'next/server';
import { PublicEnvScript } from 'next-runtime-env';
import ProvidersBundleWrapper from '@/components/ProvidersBundleWrapper';
import Layout from '@/components/Layout';
import { getFeatures } from '@/lib/server/features';

const geistSans = localFont({
  src: "./fonts/GeistVF.woff",
  variable: "--font-geist-sans",
  weight: "100 900",
});
const geistMono = localFont({
  src: "./fonts/GeistMonoVF.woff",
  variable: "--font-geist-mono",
  weight: "100 900",
});

export const metadata: Metadata = {
  title: "Mallow",
  description: "Do smore with your stables",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Rendered at each request, never once at build time: the feature flags are those of the running server.
  await connection()
  return (
    <html lang="en">
      <head>
        <link rel="icon" href="/mallowLogoPurple.svg" type="image/x-icon"/>
        {/* By default, next inlines the .env at build time. This library allows runtime env. */}
        <PublicEnvScript />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {/* Here only, never in a page: the providers must not mount again when the page changes. Mounted again,
            wagmi reconnects the wallet, and "Disconnect" can then do nothing until a reload. */}
        <ProvidersBundleWrapper features={getFeatures()}>
          <Layout>{children}</Layout>
        </ProvidersBundleWrapper>
      </body>
    </html>
  );
}
