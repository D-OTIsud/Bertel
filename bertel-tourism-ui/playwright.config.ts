import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.PLAYWRIGHT_PORT ?? process.env.PORT ?? 3002);
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${port}`;
const shouldStartWebServer = process.env.PLAYWRIGHT_SKIP_WEBSERVER !== '1';
const imageTest = process.env.BERTEL_IMAGE_TEST === '1';
if (imageTest && (shouldStartWebServer || baseURL !== 'http://127.0.0.1:3000' ||
    !/^synthetic-image-[a-f0-9]{32}$/.test(process.env.BERTEL_IMAGE_FIXTURE ?? ''))) {
  throw new Error('Image tests require the isolated demo runtime and synthetic fixture');
}

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    trace: 'on-first-retry',
    // Drop non-local traffic even in specs without a request interceptor. Port 1
    // is deliberately closed. The demo server is the sole proxy exception.
    ...(imageTest ? {
      serviceWorkers: 'block' as const,
      proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1' },
    } : {}),
  },
  webServer: shouldStartWebServer ? {
    command: `node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port ${port}`,
    env: {
      NEXT_PUBLIC_ENABLE_DEMO_MODE: 'true',
    },
    gracefulShutdown: {
      signal: 'SIGTERM',
      timeout: 500,
    },
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
    url: baseURL,
  } : undefined,
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
