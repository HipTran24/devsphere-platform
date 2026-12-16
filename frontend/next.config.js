const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  devIndicators: false,
  logging: {
    incomingRequests: { ignore: [/\/oauth\/(google|github)\/callback/, /\/api\/v1\/auth\/(google|github)\/callback/] },
  },
  async rewrites() {
    const backendUrl = (process.env.DEVSPHERE_BACKEND_URL || 'http://localhost:8080').replace(/\/$/, '');
    return [
      { source: '/ws', destination: `${backendUrl}/ws` },
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
