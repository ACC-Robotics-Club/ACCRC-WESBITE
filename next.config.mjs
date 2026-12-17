/** @type {import('next').NextConfig} */
const nextConfig = {
  // Vercel runs the full Next.js server so the task-management API routes
  // (AI schedule extraction, cron scheduler, member login provisioning) work.
  // Set STATIC_EXPORT=1 to build the old static site (out/) for Cloudflare Pages.
  ...(process.env.STATIC_EXPORT === '1' ? { output: 'export' } : {}),
  images: {
    unoptimized: true,
  },
  trailingSlash: true,
  serverExternalPackages: ['pdf-parse', 'mammoth', 'xlsx'],
  turbopack: {
    // Keep module resolution inside this checkout instead of selecting an
    // unrelated lockfile from a parent directory.
    root: process.cwd(),
  },
};

export default nextConfig;
