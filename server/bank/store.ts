import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export interface BankTransaction {
  id: string;
  account: string;
  date: string;
  amount: number;
  currency: string;
  payee: string;
  description: string;
}

export interface Account {
  key: string; // stays the same across consents
  uid: string; // changes with every consent
  name?: string;
}

export function openStore(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS bank_transactions (
      id TEXT PRIMARY KEY, account TEXT NOT NULL, date TEXT NOT NULL,
      amount REAL NOT NULL, currency TEXT NOT NULL, payee TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS bank_rules (match TEXT PRIMARY KEY, category TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bank_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);

  const get = <T>(key: string): T | undefined => {
    const row = db.prepare('SELECT value FROM bank_state WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : undefined;
  };
  const set = (key: string, value: unknown) =>
    db.prepare('INSERT OR REPLACE INTO bank_state (key, value) VALUES (?, ?)').run(key, JSON.stringify(value));
  const remove = (key: string) => db.prepare('DELETE FROM bank_state WHERE key = ?').run(key);

  const insert = db.prepare(`INSERT OR REPLACE INTO bank_transactions
    (id, account, date, amount, currency, payee, description)
    VALUES (@id, @account, @date, @amount, @currency, @payee, @description)`);
  const save = db.transaction((rows: BankTransaction[]) => rows.forEach((row) => insert.run(row)));
  const all = () => db.prepare('SELECT * FROM bank_transactions ORDER BY date DESC, id').all() as BankTransaction[];

  const rules = () => db.prepare('SELECT * FROM bank_rules').all() as { match: string; category: string }[];
  const setRule = (match: string, category: string) =>
    db.prepare('INSERT OR REPLACE INTO bank_rules (match, category) VALUES (?, ?)').run(match, category);

  return { get, set, remove, save, all, rules, setRule };
}

export type Store = ReturnType<typeof openStore>;
