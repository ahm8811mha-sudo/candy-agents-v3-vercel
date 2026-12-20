import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { PUBLIC_PAGE_HEADER } from "@/lib/security/publicPages";
import "./orvanta-tokens.css";
import "./globals.css";
import "./brand.css";
import "./facade.css";
import "./orvanta-exact-logo.css";
import "./orvanta-logo-final.css";
import "./system.css";
import "./workspace.css";
import "./orvanta-calm.css";
import "./orvanta-linear.css";
import "./orvanta-stripe-docs.css";
import "./spatial-glass.css";
import ThemeShell from "@/components/ThemeShell";
import AppShell from "@/components/AppShell";
import PwaRegister from "@/components/PwaRegister";

const THEME_BOOTSTRAP_SCRIPT = `(function(){try{var t=localStorage.getItem('orvanta-theme');var theme=t==='dark'?'dark':'light';var el=document.documentElement;el.setAttribute('data-theme',theme);el.classList.toggle('dark',theme==='dark');el.style.colorScheme=theme;}catch(e){document.documentElement.setAttribute('data-theme','light');}})();`;

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL || "https://candy-agents-v3-vercel.vercel.app"
  ),
  title: {
    default: "Orvanta | AI Business Operating System",
    template: "%s | Orvanta",
  },
  description:
    "أورفانتا نظام تشغيل ذكي للأعمال والتجارة والاستثمار، يحوّل الأفكار والقرارات إلى مشاريع ومهام ومؤشرات تنفيذ قابلة للتتبع.",
  applicationName: "Orvanta",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/orvanta-mark.svg", type: "image/svg+xml" }],
    shortcut: "/orvanta-mark.svg",
    apple: [{url:"/office-180.png",sizes:"180x180",type:"image/png"}],
  },
  appleWebApp: {
    capable: true,
    title: "Orvanta",
    statusBarStyle: "default",
  },
  openGraph: {
    type: "website",
    locale: "ar_SA",
    siteName: "Orvanta",
    title: "Orvanta | AI Business Operating System",
    description:
      "من القرار إلى التنفيذ عبر وكلاء ذكاء اصطناعي، حوكمة تشغيلية، ومركز قرار موحّد.",
    images: [
      {
        url: "/orvanta-logo.svg",
        width: 740,
        height: 453,
        alt: "Orvanta",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Orvanta | AI Business Operating System",
    description: "من القرار إلى التنفيذ عبر نظام تشغيل أعمال مدعوم بالذكاء الاصطناعي.",
    images: ["/orvanta-logo.svg"],
  },
  robots: {
    index: false,
    follow: false,
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#EEF3F9" },
    { media: "(prefers-color-scheme: dark)", color: "#070A10" },
  ],
  colorScheme: "light dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const headerStore = await headers();
  const publicPage = headerStore.get(PUBLIC_PAGE_HEADER) === "1";
  return (
    <html lang="ar" dir="rtl" data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP_SCRIPT }} />
        <link rel="preload" href="/fonts/cairo-arabic.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/sora-latin.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body>
        <ThemeShell>
          {publicPage ? children : <AppShell>{children}</AppShell>}
        </ThemeShell>
        <PwaRegister />
      </body>
    </html>
  );
}
