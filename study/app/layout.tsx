import type { Metadata, Viewport } from "next";
import { OvertakeToast } from "@/components/overtake-toast";
import { Toaster } from "@/components/ui/sonner";
import { SITE_URL } from "@/lib/site";
import { Providers } from "./providers";
import "./globals.css";

const SHARE_TITLE = "Can you tell what’s real?";
const SHARE_DESCRIPTION =
  "Real footage or AI? Make your call for a chance to win a £100 gift card.";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: "Spot the Fake",
  title: `${SHARE_TITLE} · Spot the Fake`,
  description: SHARE_DESCRIPTION,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "en_GB",
    url: "/",
    siteName: "Spot the Fake",
    title: SHARE_TITLE,
    description: SHARE_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: SHARE_TITLE,
    description: SHARE_DESCRIPTION,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <Providers>{children}</Providers>
        <OvertakeToast />
        <Toaster />
      </body>
    </html>
  );
}
