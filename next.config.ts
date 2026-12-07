import type { NextConfig } from "next";

// CSP (Doc 2 §9.5). No nonces: prerendered shells (cacheComponents) cannot carry one, so scripts use 'unsafe-inline';
// everything else stays strict. 'unsafe-eval' is dev only (React debugging).
const isDev = process.env.NODE_ENV !== "production";
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  // Research moved into the Ideas page. Old links and bookmarks still work.
  async redirects() {
    return [{ source: "/research", destination: "/ideas?tab=channels", permanent: false }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          // Older browsers that do not read frame-ancestors, and the browser features this app never uses.
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=()" },
        ],
      },
      {
        // Signed media files are data, never pages: nothing in them may run or load anything (later entry wins over the one above).
        source: "/api/media/:path*",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; sandbox" }],
      },
    ];
  },
  /* config options here */
  poweredByHeader: false,
  cacheComponents: true,
  // A 1 MB watermark logo plus the form around it is over the 1 MB default for server actions.
  experimental: { serverActions: { bodySizeLimit: "2mb" } },
  partialPrefetching: true,
  turbopack: {
    // A stray ~/package-lock.json made Turbopack watch the whole home folder (dev reloaded non-stop on any file change there).
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
      // The scene kit (Preview tab) imports its script fonts by URL.
      "*.ttf": { type: "asset" },
    },
  },
};

export default nextConfig;
