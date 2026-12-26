import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createApi } from './client';
import { openStore } from './store';
import { finishConsent, startConsent, sync } from './sync';

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in .env (see .env.example)`);
  return value;
}

const store = openStore(fileURLToPath(new URL('../../data/bank.db', import.meta.url)));
const api = createApi(env('EB_APP_ID'), readFileSync(env('EB_KEY_PATH'), 'utf8'));
const command = process.argv[2];

function fail(error: Error) {
  console.error(error.message);
  process.exit(1);
}

const page = (text: string) => `<!doctype html><meta charset="utf-8"><p>${text}</p>`;

if (command === 'connect') {
  const redirect = env('EB_REDIRECT_URL');
  const port = Number(process.env.EB_PORT || 3002);
  // Listens on this machine only; the Cloudflare tunnel is what forwards to it.
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (url.pathname === '/privacy') return res.end(page('Private app for its owner only. Bank data stays on the owner\'s computer.'));
    if (url.pathname === '/terms') return res.end(page('Private app for personal, non-commercial use by its owner.'));
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (url.pathname !== '/callback' || !code || !state) {
      res.statusCode = 404;
      return res.end(page('Not found'));
    }
    try {
      const count = await finishConsent(api, store, code, state);
      res.end(page('Bank connected. You can close this page.'));
      console.log(`Connected ${count} account(s). Now run: npm run bank:sync`);
      server.close();
    } catch (error) {
      console.error(error);
      res.statusCode = 400;
      res.end(page('Could not connect. Check the terminal.'));
    }
  });
  server.listen(port, '127.0.0.1', () => {
    startConsent(api, store, redirect)
      .then((link) => console.log(`Open this link within 15 minutes and sign in with BankID:\n\n${link}\n`))
      .catch(fail);
  });
} else if (command === 'sync') {
  sync(api, store, Number(process.argv[3] || 30))
    .then((count) => console.log(`Saved ${count} booked transaction(s).`))
    .catch(fail);
} else {
  console.log('Usage: cli.ts connect | sync [days]');
}
