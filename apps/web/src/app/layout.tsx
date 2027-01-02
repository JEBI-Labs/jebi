import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";
import "./motion.css";
import { Providers } from "./providers";
import { SiteHeader } from "./_components/SiteHeader";
import { SiteFooter } from "./_components/SiteFooter";
import { SiteChrome } from "./_components/SiteChrome";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Display face of the Rail system (design/fonts, OFL): headlines and card titles only.
const bricolage = localFont({
  src: "./fonts/bricolage.woff2",
  variable: "--font-bricolage",
  weight: "200 800",
  display: "swap",
  declarations: [{ prop: "font-stretch", value: "75% 100%" }],
});

function siteUrl(): URL {
  try {
    return new URL(process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000");
  } catch {
    return new URL("http://localhost:3000");
  }
}

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  title: { default: "JEBI — any GIWA transaction, one shareable card", template: "%s · JEBI" },
  description:
    "A link that opens into a verified card you can run right in the feed. Anyone can compose one and earn when it runs. Live on GIWA Sepolia.",
  applicationName: "JEBI",
  openGraph: {
    siteName: "JEBI",
    type: "website",
    title: "JEBI — any GIWA transaction, one shareable card",
    description: "A link that opens into a verified card you can run right in the feed.",
  },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: "#0B0A08",
  colorScheme: "dark",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="dark" data-scroll-behavior="smooth" className={`${geistSans.variable} ${geistMono.variable} ${bricolage.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <Providers>
          <SiteChrome><SiteHeader /></SiteChrome>
          <main id="main" className="flex flex-1 flex-col">
            {children}
          </main>
          <SiteChrome><SiteFooter /></SiteChrome>
        </Providers>
      </body>
    </html>
  );
}
