import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  eslint: {
    // Ignore during production build (disable after full typing)
    ignoreDuringBuilds: false,
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  // Pro and its Settings are now the Dashboard: old links and bookmarks still work.
  async redirects() {
    return ['/pro', '/settings'].map(source => ({ source, destination: '/dashboard', permanent: false }))
  },
}

export default nextConfig;
