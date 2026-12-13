// Playwright runs the browser tests in tests/*.spec.js against tests/harness.html, served by
// scripts/serve.js. Nothing is built: the page loads src/jarvisui.js as a native ES module.
import { defineConfig, devices } from '@playwright/test'

const PORT = Number(process.env.PORT || 4173)

export default defineConfig({
    testDir: './tests',
    testMatch: '**/*.spec.js',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    reporter: process.env.CI ? 'github' : 'list',
    use: { baseURL: `http://127.0.0.1:${PORT}` },
    projects: [
        { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
        { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    ],
    webServer: {
        command: `node scripts/serve.js ${PORT}`,
        url: `http://127.0.0.1:${PORT}/tests/harness.html`,
        reuseExistingServer: !process.env.CI,
        timeout: 30000,
    },
})
