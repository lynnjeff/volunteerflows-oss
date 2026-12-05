import type { Metadata, Viewport } from "next";
import "./globals.css";
import { FeedbackHost } from "@/components/ui/feedback";

export const metadata: Metadata = {
  title: "VolunteerFlows",
  description: "School volunteer scheduling — open, pick a slot, show up, see hours.",
  applicationName: "VolunteerFlows",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "VolunteerFlows",
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#1E5B3E" },
    { media: "(prefers-color-scheme: dark)", color: "#121412" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const THEME_SCRIPT = `(function(){var d=document.documentElement,m=window.matchMedia('(prefers-color-scheme: dark)');function a(){var p='system';try{p=localStorage.getItem('vf-theme')||'system'}catch(e){}var t=p==='dark'||(p==='system'&&m.matches)?'dark':'light';d.setAttribute('data-theme',t);d.style.colorScheme=t;}a();window.__vfApplyTheme=a;try{m.addEventListener('change',a)}catch(e){m.addListener&&m.addListener(a)}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Theme before first paint (no flash). Allowed by CSP script-src 'unsafe-inline'. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      </head>
      <body>
        <a className="skip-link" href="#main">Skip to content</a>
        {children}
        <FeedbackHost />
        <script
          dangerouslySetInnerHTML={{
            __html: `window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__vfBip=e;window.dispatchEvent(new Event('vf-bip'));});if('serviceWorker' in navigator){window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{});});}`,
          }}
        />
      </body>
    </html>
  );
}
