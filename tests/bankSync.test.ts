import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { signJwt, type Api } from '../server/bank/client';
import { openStore } from '../server/bank/store';
import { finishConsent, startConsent, sync, type RawTransaction } from '../server/bank/sync';

const coffee: RawTransaction = {
  transaction_amount: { amount: '45.00', currency: 'SEK' },
  credit_debit_indicator: 'DBIT', status: 'BOOK', booking_date: '2026-12-23',
  creditor: { name: 'Cafe' },
};

test('signs a token the public key accepts', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const [head, body, signature] = signJwt('app', privateKey.export({ type: 'pkcs8', format: 'pem' }) as string).split('.');
  assert.equal(JSON.parse(Buffer.from(head, 'base64url').toString()).kid, 'app');
  assert.ok(createVerify('RSA-SHA256').update(`${head}.${body}`).verify(publicKey, signature, 'base64url'));
});

test('connects, pages through results and can sync twice without duplicates', async () => {
  let state = '';
  const api = (async (path: string, body?: { state?: string }) => {
    if (path.startsWith('/aspsps')) return { aspsps: [{ name: 'SEB', maximum_consent_validity: 7776000 }] };
    if (path === '/auth') { state = body!.state!; return { url: 'https://bank.example' }; }
    if (path === '/sessions') return { accounts: [{ uid: 'u1', identification_hash: 'h1' }] };
    return path.includes('continuation_key')
      ? { transactions: [coffee, { ...coffee, status: 'PDNG' }] }
      : { transactions: [coffee], continuation_key: 'next' };
  }) as Api;
  const store = openStore(':memory:');
  await startConsent(api, store, 'https://example.com/callback');
  await assert.rejects(finishConsent(api, store, 'code', 'wrong'));
  assert.equal(await finishConsent(api, store, 'code', state), 1);
  await assert.rejects(finishConsent(api, store, 'code', state));
  await sync(api, store);
  await sync(api, store);
  assert.equal(store.all().length, 2); // two identical coffees, pending one skipped
  assert.equal(store.all()[0].amount, -45);
});
