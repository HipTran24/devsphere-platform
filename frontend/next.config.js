const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  devIndicators: false,
  logging: {
    incomingRequests: { ignore: [/\/oauth\/(google|github)\/callback/, /\/api\/v1\/auth\/(google|github)\/callback/] },
  },
  async redirects() {
    const localPreview = process.env.NODE_ENV === 'development'
      && (process.env.NEXT_PUBLIC_AUTH_MOCK === 'true' || Boolean(process.env.DEVSPHERE_LOCAL_GANTT_CONFIG));
    if (localPreview) return [];
    // Resolve both aliases before the auth provider mounts and rotates the session cookie.
    return ['client', 'milestones'].map((segment) => ({
      source: `/w/:slug/${segment}`,
      destination: '/w/:slug/projects?section=client',
      permanent: false,
    }));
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
