/**
 * SOT: root-layout, app-shell, providers
 * WHAT   The document shell and the one provider the whole app needs.
 * WHY    Deliberately thin. A provider here runs for every route including /sign-in, so the
 *        only thing that belongs is the tRPC client. `AutumnProvider` used to sit here to
 *        feed the vendor's own <PricingTable/>, which called billing endpoints mounted
 *        outside the block - no role gate, no rate limit, no audit row. Autumn is still the
 *        billing vendor; it is reached through its adapter over the bus, via billing.manage
 *        like every other mutation.
 * HOW    Anything reading an environment variable here must go through @foodos/env, not
 *        `process.env` - this file is a .tsx, which the no-process-env plugin did not cover
 *        until that glob was widened.
 * WHERE  apps/web/src/trpc/react.tsx, apps/web/src/features/billing/plan-table.tsx
 */

import { Toaster } from "@foodos/ui/toast";
import type { Metadata, Viewport } from "next";
import {
  Inter,
  Noto_Sans_Devanagari,
  Noto_Sans_Malayalam,
  Noto_Sans_Tamil,
} from "next/font/google";
import { themeBootScript } from "@/features/table/theme";

import { TRPCReactProvider } from "@/trpc/react";
import "./globals.css";

/**
 * Self-hosted by next/font: no request to Google at runtime, `size-adjust` on the fallback so
 * swapping in Inter does not shift the layout, and only the Latin subset ships.
 */
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

/**
 * The diner app speaks Hindi, Malayalam and Tamil, and Inter has none of those scripts, so
 * each phone used to draw them in whatever system font it had - three looks, and on some
 * Android builds glyphs with clipped ascenders inside a 44px button. These sit after Inter in
 * `--font-sans`, so Latin text never touches them, and `preload: false` plus each face's
 * unicode-range means a browser downloads one only on a screen that actually shows that
 * script. A dashboard in English costs nothing but a few lines of @font-face.
 */
const devanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  variable: "--font-devanagari",
  display: "swap",
  preload: false,
});
const malayalam = Noto_Sans_Malayalam({
  subsets: ["malayalam"],
  variable: "--font-malayalam",
  display: "swap",
  preload: false,
});
const tamil = Noto_Sans_Tamil({
  subsets: ["tamil"],
  variable: "--font-tamil",
  display: "swap",
  preload: false,
});
const fontVariables = [inter, devanagari, malayalam, tamil].map((font) => font.variable).join(" ");

export const metadata: Metadata = {
  title: "FoodOS",
  description: "A SaaS platform where the architecture enforces itself.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#09090b" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={fontVariables}>
      <head>
        {/* Before paint, so a returning visitor never sees a flash of the wrong theme. */}
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed literal from our own module, not user input */}
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body>
        {/* Autumn is still the billing vendor, but it is reached through its adapter over
            the bus, not through a provider in the browser. `AutumnProvider` existed to feed
            the vendor's own <PricingTable/>, which called endpoints mounted outside the
            block. Checkout now goes through billing.manage like every other mutation. */}
        <TRPCReactProvider>
          <Toaster>{children}</Toaster>
        </TRPCReactProvider>
      </body>
    </html>
  );
}
