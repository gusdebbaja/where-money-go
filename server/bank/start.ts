import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { accessVerifier } from './access';
import { createApp } from './app';
import { createApi } from './client';
import { openStore } from './store';
import { startConsent, sync } from './sync';

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in .env (see .env.example)`);
  return value;
}

const store = openStore(fileURLToPath(new URL('../../data/bank.db', import.meta.url)));
const api = createApi(env('EB_APP_ID'), readFileSync(env('EB_KEY_PATH'), 'utf8'));
const redirect = env('EB_REDIRECT_URL');
const { CF_TEAM_DOMAIN, CF_AUD } = process.env;
const verify = CF_TEAM_DOMAIN && CF_AUD ? accessVerifier(CF_TEAM_DOMAIN, CF_AUD) : null;
const port = Number(process.env.EB_PORT || 3002);

async function refresh() {
  const validUntil = store.get<string>('validUntil');
  if (!store.get('accounts') || (validUntil && Date.parse(validUntil) < Date.now())) {
    const link = await startConsent(api, store, redirect);
    console.log(`Open this link within 15 minutes and sign in with BankID:\n\n${link}\n`);
  } else {
    console.log(`Saved ${await sync(api, store)} transaction(s).`);
  }
}
const run = () => refresh().catch((error: Error) => console.error(error.message));

// Listens on this machine only; the Cloudflare tunnel is what forwards to it.
createApp(api, store, verify).listen(port, '127.0.0.1', () => {
  console.log(`Running on port ${port}. Connector ${verify ? 'is protected by Cloudflare Access' : 'is off until CF_TEAM_DOMAIN and CF_AUD are set'}.`);
  void run();
  // banks limit unattended fetching, so four times a day
  setInterval(run, 6 * 3_600_000);
});
