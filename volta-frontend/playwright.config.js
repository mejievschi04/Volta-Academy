import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Teste end-to-end: pornesc un backend pe o bază SQLite separată (recreată la fiecare rulare din
// E2eSeeder) și Vite pe alte porturi decât cele de dezvoltare, deci nu ating datele locale.
const root = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(root, '../volta-backend');
const dbPath = path.join(backendDir, 'storage/framework/testing/e2e.sqlite');
// fișierele încărcate în teste (ex. imagini din editorul de lecții), golit la fiecare rulare
const publicRoot = path.join(backendDir, 'storage/framework/testing/e2e-public');
const BACKEND_PORT = 8011;
const REVERB_PORT = 8091;
const FRONTEND_PORT = 5175;
const frontendUrl = `http://localhost:${FRONTEND_PORT}`;

const backendEnv = {
	APP_ENV: 'local',
	APP_DEBUG: 'false',
	APP_URL: frontendUrl,
	FRONTEND_URL: frontendUrl,
	SANCTUM_STATEFUL_DOMAINS: `localhost:${FRONTEND_PORT}`,
	SESSION_DOMAIN: '',
	SESSION_DRIVER: 'database',
	DB_CONNECTION: 'sqlite',
	DB_DATABASE: dbPath,
	PUBLIC_STORAGE_ROOT: publicRoot,
	CACHE_STORE: 'array',
	QUEUE_CONNECTION: 'sync',
	MAIL_MAILER: 'array',
	LOG_CHANNEL: 'null',
	// fără apeluri AI reale din teste
	GROQ_API_KEY: '',
	OPENAI_API_KEY: '',
	HUGGINGFACE_API_KEY: '',
	// chat instant: server Reverb propriu testelor
	BROADCAST_CONNECTION: 'reverb',
	REVERB_APP_ID: 'volta-e2e',
	REVERB_APP_KEY: 'volta-e2e-key',
	REVERB_APP_SECRET: 'volta-e2e-secret',
	REVERB_HOST: '127.0.0.1',
	REVERB_PORT: String(REVERB_PORT),
	REVERB_SCHEME: 'http',
	REVERB_SERVER_PORT: String(REVERB_PORT),
	REVERB_PUBLIC_HOST: '',
	REVERB_PUBLIC_PORT: '',
	REVERB_PUBLIC_SCHEME: '',
};

export default defineConfig({
	testDir: './e2e',
	fullyParallel: false,
	workers: 1,
	retries: process.env.CI ? 1 : 0,
	timeout: 60_000,
	expect: { timeout: 15_000 },
	reporter: [['list']],
	use: {
		baseURL: frontendUrl,
		// Chrome-ul instalat pe sistem: nu e nevoie de `npx playwright install`
		channel: 'chrome',
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
	},
	projects: [
		{ name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
		{ name: 'mobile', use: { ...devices['Pixel 7'], channel: 'chrome' } },
	],
	webServer: [
		{
			command: `rm -f "${dbPath}" && touch "${dbPath}" && rm -rf "${publicRoot}" && mkdir -p "${publicRoot}" && php artisan migrate:fresh --seed --seeder=E2eSeeder --force && php artisan serve --port=${BACKEND_PORT}`,
			cwd: backendDir,
			env: backendEnv,
			url: `http://localhost:${BACKEND_PORT}/up`,
			reuseExistingServer: false,
			timeout: 120_000,
		},
		{
			command: `php artisan reverb:start --host=127.0.0.1 --port=${REVERB_PORT}`,
			cwd: backendDir,
			env: backendEnv,
			port: REVERB_PORT,
			reuseExistingServer: false,
			timeout: 60_000,
		},
		{
			command: `npx vite --port ${FRONTEND_PORT} --strictPort`,
			cwd: root,
			env: { VOLTA_BACKEND_URL: `http://localhost:${BACKEND_PORT}`, VOLTA_REVERB_URL: `http://127.0.0.1:${REVERB_PORT}` },
			url: frontendUrl,
			reuseExistingServer: false,
			timeout: 120_000,
		},
	],
});
