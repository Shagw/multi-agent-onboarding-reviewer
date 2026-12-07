import { existsSync } from 'node:fs';

/** Load server/.env (git-ignored). Imported first so every module sees the values. */
if (existsSync('.env')) process.loadEnvFile('.env');
