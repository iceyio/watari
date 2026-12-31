import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: 'e2e',
	fullyParallel: true,
	workers: 3,
	// The longest tests take about 16 s on the machines of GitHub, and more when these are busy.
	timeout: 60_000,
	// WebKit fails now and then on the machines of GitHub. What needed another try is listed as flaky.
	retries: process.env['CI'] ? 2 : 0,
	forbidOnly: !!process.env['CI'],
	reporter: 'list',
	use: { baseURL: 'http://localhost:4173' },
	// The production build, as it is served.
	webServer: { command: 'npm run preview', port: 4173, reuseExistingServer: !process.env['CI'] },
	projects: [
		{ name: 'chromium', use: devices['Desktop Chrome'] },
		{ name: 'firefox', use: devices['Desktop Firefox'] },
		{
			name: 'webkit',
			use: devices['Desktop Safari'],
			// The first pages can take over 5 s to load the converter on the machines of GitHub.
			expect: { timeout: 30_000 }
		},
		{ name: 'phone', use: devices['Pixel 7'] }
	]
});
