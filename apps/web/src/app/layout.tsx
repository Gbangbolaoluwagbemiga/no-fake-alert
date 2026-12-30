import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Host_Grotesk } from "next/font/google";
import { Providers } from "@/components/providers";
import { SiteHeader } from "@/components/app/site-header";
import { SiteFooter } from "@/components/app/site-footer";
import { SITE_URL } from "@/lib/config";
import "./globals.css";

const sans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const display = Host_Grotesk({ variable: "--font-display", subsets: ["latin"] });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "No Fake Alert: fake alerts end here", template: "%s · No Fake Alert" },
  description:
    "Turn the email a bank already signs into a zero-knowledge proof that a payment arrived, checked by a contract on Stellar. The email never leaves your device. Live on testnet, starting with naira.",
  openGraph: { title: "No Fake Alert", description: "Make bank transfers provable. Zero-knowledge proof of payment from the bank's own signed email, on Stellar.", type: "website" },
  // The preview image is opengraph-image.png in this folder; Next adds it to every page.
  twitter: { card: "summary_large_image" },
  applicationName: "No Fake Alert",
  icons: {
    icon: [{ url: "/favicon.ico", sizes: "16x16 32x32 48x48" }, { url: "/icons/favicon.svg", type: "image/svg+xml" }, { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: "/icons/apple-touch-icon.png",
  },
  appleWebApp: { capable: true, title: "No Fake Alert", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#0b1512" }, { color: "#f8fbf9" }],
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${sans.variable} ${mono.variable} ${display.variable} h-full antialiased`}>
      <body className="grain flex min-h-full flex-col">
        <Providers>
          <SiteHeader />
          <main className="flex-1">{children}</main>
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
