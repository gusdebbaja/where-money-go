import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { SignJWT, generateKeyPair } from 'jose';
import { accessVerifier } from '../server/bank/access';
import { createApp } from '../server/bank/app';
import type { Api } from '../server/bank/client';
import { openStore, type BankTransaction } from '../server/bank/store';
import { categorized, periods, recurring } from '../server/bank/report';
import { sync } from '../server/bank/sync';

const tx = (id: string, date: string, amount: number, payee: string, description = ''): BankTransaction =>
  ({ id, date, amount, payee, description, account: 'a', currency: 'SEK' });

test('periods run from salary to salary and budgets count subcategories', () => {
  const store = openStore(':memory:');
  store.save([
    tx('1', '2026-11-25', 40000, 'Work', 'Lön'), tx('2', '2026-11-26', -500, 'ICA Nara'),
    tx('3', '2026-12-23', 40000, 'Work', 'LÖN'), tx('4', '2026-12-24', -100, 'Cafe'),
    tx('5', '2026-12-24', -900, 'Me'),
  ]);
  store.setRule('cafe', 'c01_05');
  store.setRule('5', 'c11');
  const [first, second] = periods(categorized(store), { c01: 1000 });
  assert.equal(first.endsBefore, '2026-12-23');
  assert.equal(first.budgets[0].left, 500);
  assert.deepEqual(second.spent, { c01_05: 100 });
});

test('the connector answers only with a valid Access token', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const verify = accessVerifier('team.example', 'aud', async () => publicKey);
  const sign = (audience: string) => new SignJWT({}).setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://team.example').setAudience(audience).setExpirationTime('5m').sign(privateKey);
  const store = openStore(':memory:');
  store.save([tx('1', '2026-12-01', -1, 'Shop, "A"')]);

  for (const [check, token, status] of [
    [null, await sign('aud'), 503], [verify, undefined, 403], [verify, await sign('other'), 403], [verify, await sign('aud'), 200],
  ] as const) {
    const server = createApp((async () => ({})) as Api, store, check).listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json', accept: 'application/json, text/event-stream',
        ...(token ? { 'cf-access-jwt-assertion': token } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'query_transactions', arguments: {} } }),
    });
    assert.equal(res.status, status);
    const body = await res.text();
    if (status === 200) assert.match(JSON.parse(body).result.structuredContent.csv, /Shop, ""A""/);
    server.close();
  }
});

test('money moved between own accounts is left out', () => {
  const store = openStore(':memory:');
  store.save([
    tx('out', '2026-12-01', -500, 'Savings'), { ...tx('in', '2026-12-02', 500, 'Me'), account: 'b' },
    tx('shop', '2026-12-01', -90, 'Shop'), tx('refund', '2026-12-02', 90, 'Shop'), // same account: not a transfer
  ]);
  const byId = Object.fromEntries(categorized(store).map((t) => [t.id, t.category]));
  assert.deepEqual([byId.out, byId.in, byId.shop], ['c11', 'c11', 'c10']);
});

test('finds monthly payments and ignores irregular or stopped ones', () => {
  const store = openStore(':memory:');
  store.save([
    tx('1', '2026-10-31', -189, 'HBO 26-10-31'), tx('2', '2026-11-30', -189, 'HBO 26-11-30'),
    tx('3', '2026-12-01', -300, 'ICA'), tx('4', '2026-12-05', -310, 'ICA'),
    tx('5', '2026-08-01', -50, 'Old'), tx('6', '2026-09-01', -50, 'Old'),
  ]);
  const found = recurring(categorized(store), '2026-12-26');
  assert.equal(found.length, 1);
  assert.equal(found[0].nextExpected.date, '2026-12-30');
});

test('keeps the spendable balance, and survives a failed balance call', async () => {
  const store = openStore(':memory:');
  store.set('accounts', [{ uid: 'u', key: 'k', name: 'Salary account' }]);
  let fail = false;
  const api = (async (path: string) => {
    if (!path.endsWith('/balances')) return { transactions: [] };
    if (fail) throw new Error('down');
    return { balances: ['CLBD', 'ITAV'].map((type, i) => ({ balance_type: type, balance_amount: { amount: `${i + 1}`, currency: 'SEK' } })) };
  }) as Api;
  await sync(api, store);
  fail = true;
  await sync(api, store);
  assert.equal(store.get<{ amount: number }[]>('balances')![0].amount, 2);
});

test('one budget can cover several categories', () => {
  const store = openStore(':memory:');
  store.save([tx('1', '2026-12-23', 40000, 'Work', 'Lön'), tx('2', '2026-12-24', -100, 'A'), tx('3', '2026-12-24', -50, 'B')]);
  store.setRule('2', 'c02_01');
  store.setRule('3', 'c13');
  assert.equal(periods(categorized(store), { 'c02+c13': 200 })[0].budgets[0].used, 150);
});
