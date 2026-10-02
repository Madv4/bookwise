import type { NextConfig } from 'next';
const config: NextConfig = {
  // Windows development may lack symlink privileges; Linux Docker builds use standalone output.
  ...(process.platform === 'win32' ? {} : { output: 'standalone' as const }),
  poweredByHeader: false,
  transpilePackages: ['@bookwise/shared'],
};
export default config;
