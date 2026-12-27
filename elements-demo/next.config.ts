import type { NextConfig } from 'next';

const asText = { condition: { query: '?raw' }, type: 'text' } as const;

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: true,
  // The pages show some of the app's own files: `import source from '@/file.ts?raw'`.
  turbopack: { rules: { '*.ts': asText, '*.tsx': asText } },
};

export default nextConfig;
