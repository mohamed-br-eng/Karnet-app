import type { NextConfig } from 'next';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
];

const nextConfig: NextConfig = {
  // the app screen boots an imperative UI once; StrictMode's double mount would start it twice
  reactStrictMode: false,
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
    ];
  },
  async rewrites() {
    return [
      { source: '/', destination: '/landing/fr.html' },
      { source: '/ar', destination: '/landing/ar.html' },
    ];
  },
  async redirects() {
    return [{ source: '/fr', destination: '/', permanent: true }];
  },
};

export default nextConfig;
