// @ts-check
/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          // HTTPS is terminated at the proxy; tell browsers to stay on HTTPS.
          ...(process.env.NODE_ENV === "production"
            ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
            : []),
        ],
      },
    ];
  },
  // The cloud workspace proxies the dev server through this hostname.
  allowedDevOrigins: [
    "63piir0uuh-3001.agent37.app",
    "4q8cekab44-3001.agent37.app",
    "pv-9489d91a2579-a37l-753fa83b-430a-4a6a-8bf3-65c44f92a7d0.freebuff.site",
    "pv-9489d91a2579-a37l-1c16952d-e9f3-4a88-885e-40de8cd20b59.freebuff.site",
  ],
};

export default nextConfig;
