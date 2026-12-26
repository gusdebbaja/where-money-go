import { createHash, randomUUID } from 'node:crypto';
import type { Api } from './client';
import type { Account, BankTransaction, Store } from './store';

export interface RawTransaction {
  entry_reference?: string | null;
  transaction_amount: { amount: string; currency: string };
  credit_debit_indicator: 'CRDT' | 'DBIT';
  status?: string;
  booking_date?: string | null;
  value_date?: string | null;
  transaction_date?: string | null;
  creditor?: { name?: string | null } | null;
  debtor?: { name?: string | null } | null;
  remittance_information?: string[] | null;
}

const DAY = 86_400_000;

/** Booked transactions only. Without a bank reference, identical rows are numbered so none is lost. */
export function normalize(account: string, raw: RawTransaction[]): BankTransaction[] {
  const seen = new Map<string, number>();
  return raw
    .filter((t) => !t.status || t.status === 'BOOK')
    .map((t) => {
      const out = t.credit_debit_indicator === 'DBIT';
      const date = t.booking_date ?? t.value_date ?? t.transaction_date ?? '';
      const amount = (out ? -1 : 1) * Math.abs(Number(t.transaction_amount.amount));
      const description = t.remittance_information?.join(' ') ?? '';
      const payee = (out ? t.creditor?.name : t.debtor?.name)
        || description || 'Unknown';
      let reference = t.entry_reference;
      if (!reference) {
        const hash = createHash('sha256').update(JSON.stringify([date, amount, payee])).digest('hex').slice(0, 16);
        const n = seen.get(hash) ?? 0;
        seen.set(hash, n + 1);
        reference = `${hash}-${n}`;
      }
      return { id: `${account}:${reference}`, account, date, amount, currency: t.transaction_amount.currency, payee, description };
    });
}

/** Returns the BankID link to open. The state value ties the callback to this request. */
export async function startConsent(api: Api, store: Store, redirectUrl: string): Promise<string> {
  const { aspsps } = await api<{ aspsps: { name: string; maximum_consent_validity: number }[] }>('/aspsps?country=SE');
  const seb = aspsps.find((bank) => bank.name === 'SEB');
  if (!seb) throw new Error('SEB is not in the bank list for Sweden');
  const seconds = Math.min(seb.maximum_consent_validity, 180 * 86_400) - 3600;
  const state = randomUUID();
  const { url } = await api<{ url: string }>('/auth', {
    access: { valid_until: new Date(Date.now() + seconds * 1000).toISOString() },
    aspsp: { name: 'SEB', country: 'SE' },
    state,
    redirect_url: redirectUrl,
    psu_type: 'personal',
  });
  store.set('pendingState', { state, expires: Date.now() + 15 * 60_000 });
  return url;
}

export async function finishConsent(api: Api, store: Store, code: string, state: string): Promise<number> {
  const pending = store.get<{ state: string; expires: number }>('pendingState');
  if (!pending || pending.state !== state || pending.expires < Date.now()) {
    throw new Error('Unknown or expired sign-in attempt');
  }
  store.remove('pendingState');
  const session = await api<{
    accounts: { uid: string; identification_hash?: string; name?: string; product?: string }[];
    access?: { valid_until?: string };
  }>('/sessions', { code });
  store.set('validUntil', session.access?.valid_until ?? null);
  const accounts: Account[] = session.accounts.map((a) => ({
    uid: a.uid, key: a.identification_hash ?? a.uid, name: a.name || a.product || 'Account',
  }));
  store.set('accounts', accounts);
  return accounts.length;
}

export async function sync(api: Api, store: Store, days = 30): Promise<number> {
  const accounts = store.get<Account[]>('accounts');
  if (!accounts?.length) throw new Error('No bank connected yet');
  const from = new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
  let total = 0;
  for (const account of accounts) {
    const raw: RawTransaction[] = [];
    let next: string | null | undefined;
    do {
      const query = new URLSearchParams({ date_from: from, ...(next ? { continuation_key: next } : {}) });
      const page = await api<{ transactions: RawTransaction[]; continuation_key?: string | null }>(
        `/accounts/${account.uid}/transactions?${query}`,
      );
      raw.push(...page.transactions);
      next = page.continuation_key;
    } while (next);
    const rows = normalize(account.key, raw);
    store.save(rows);
    total += rows.length;
  }
  await syncBalances(api, store, accounts);
  return total;
}

export interface Balance { account: string; amount: number; currency: string; type: string; date: string | null }

interface RawBalance {
  balance_type: string;
  balance_amount: { amount: string; currency: string };
  reference_date?: string | null;
}

// what can be spent now comes first, booked figures after
const PREFERRED = ['ITAV', 'CLAV', 'ITBD', 'CLBD'];

async function syncBalances(api: Api, store: Store, accounts: Account[]) {
  const previous = store.get<Balance[]>('balances') ?? [];
  const result: Balance[] = [];
  for (const account of accounts) {
    const name = account.name ?? 'Account';
    try {
      const { balances } = await api<{ balances: RawBalance[] }>(`/accounts/${account.uid}/balances`);
      const rank = (b: RawBalance) => (PREFERRED.indexOf(b.balance_type) + 1) || PREFERRED.length + 1;
      const best = [...balances].sort((a, b) => rank(a) - rank(b))[0];
      if (best) {
        result.push({
          account: name, amount: Number(best.balance_amount.amount), currency: best.balance_amount.currency,
          type: best.balance_type, date: best.reference_date ?? null,
        });
      }
    } catch (error) {
      // transactions are already saved; keep the last known balance
      console.error((error as Error).message);
      const old = previous.find((b) => b.account === name);
      if (old) result.push(old);
    }
  }
  store.set('balances', result);
}
