import type { NextConfig } from 'next';
const config: NextConfig = {
  // Windows development may lack symlink privileges; Linux Docker builds use standalone output.
  ...(process.platform === 'win32' ? {} : { output: 'standalone' as const }),
  poweredByHeader: false,
  devIndicators: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
          },
        ],
      },
    ];
  },
  transpilePackages: ['@bookwise/shared'],
};
export default config;
