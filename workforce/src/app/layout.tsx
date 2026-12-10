import type { Metadata, Viewport } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "REA Workforce",
    template: "%s · REA Workforce",
  },
  description:
    "The employee app for REA Workforce: your schedule, time off, shift swaps, availability and workplace updates.",
  applicationName: "REA Workforce",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "REA Workforce", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: "#4f46e5",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
