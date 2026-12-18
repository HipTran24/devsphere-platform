import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
    testDir: './tests/e2e',
    timeout: 30000,
    fullyParallel: false,
    workers: 1,
    reporter: 'list',
    use: { baseURL: 'http://127.0.0.1:3200', trace: 'on-first-retry', channel: process.env.CI ? undefined : 'chrome' },
    projects: [
        { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
        { name: 'mobile', use: { viewport: { width: 390, height: 844 } } },
        { name: 'ai-desktop', testDir: './tests/ai', use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:3201' } },
        { name: 'ai-mobile', testDir: './tests/ai', use: { viewport: { width: 390, height: 844 }, baseURL: 'http://127.0.0.1:3201' } },
    ],
    webServer: [
        {
            command: 'npm run dev -- --hostname 127.0.0.1 --port 3200',
            url: 'http://127.0.0.1:3200',
            reuseExistingServer: !process.env.CI,
            env: { NEXT_DIST_DIR: '.next-e2e', NEXT_PUBLIC_AUTH_MOCK: 'true' },
            timeout: 120000,
        },
        {
            command: 'npm run dev -- --hostname 127.0.0.1 --port 3201',
            url: 'http://127.0.0.1:3201',
            reuseExistingServer: !process.env.CI,
            env: { NEXT_DIST_DIR: '.next-ai-e2e', NEXT_PUBLIC_AUTH_MOCK: 'false' },
            timeout: 120000,
        },
    ],
});
