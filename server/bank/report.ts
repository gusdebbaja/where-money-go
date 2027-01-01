import type { BankTransaction, Store } from './store';

/** Category ids match Bilance's, so the existing dashboard can read this data unchanged. */
export const CATEGORY_HELP =
  'c01_01 groceries, c01_02 restaurant, c01_03 alcohol/tobacco, c01_04 coffee/snacks, c01_05 food delivery, c02 shopping, ' +
  'c03_01 rent, c04 transport, c06_03 loan, c07 savings, c08_01 salary, c08 other income, c10 uncategorised, ' +
  'c11 own transfer (left out), c12 health, c13 kids';

const DEFAULTS: [RegExp, string][] = [
  [/\b(ica|willys|coop|hemk[öo]p|lidl)\b/i, 'c01_01'],
  [/systembolaget/i, 'c01_03'],
  [/espresso house|waynes/i, 'c01_04'],
  [/foodora|wolt|uber ?eats/i, 'c01_05'],
  [/circle k|\bokq8\b|st1|preem|\bsj\b|\bsl\b/i, 'c04'],
  [/apotek/i, 'c12'],
];

const SALARY = /\bl[öo]n\b/i;

export function categorize(t: BankTransaction, rules: { match: string; category: string }[]): string {
  const exact = rules.find((r) => r.match === t.id);
  if (exact) return exact.category;
  const text = `${t.payee} ${t.description}`.toLowerCase();
  // the longest matching rule is the most specific one
  const rule = rules
    .filter((r) => text.includes(r.match.toLowerCase()))
    .sort((a, b) => b.match.length - a.match.length)[0];
  if (rule) return rule.category;
  if (t.amount > 0) return SALARY.test(text) && t.amount > 20_000 ? 'c08_01' : 'c08';
  return DEFAULTS.find(([pattern]) => pattern.test(text))?.[1] ?? 'c10';
}

const DAY = 86_400_000;
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;

/** Ids of money moved between two linked accounts: same amount out and in, at most 3 days apart. */
export function ownTransfers(rows: BankTransaction[]): Set<string> {
  const ids = new Set<string>();
  const incoming = rows.filter((t) => t.amount > 0);
  for (const out of rows.filter((t) => t.amount < 0)) {
    const match = incoming
      .filter((t) => !ids.has(t.id) && t.account !== out.account && t.currency === out.currency
        && Math.abs(t.amount + out.amount) < 0.005 && daysBetween(t.date, out.date) <= 3)
      .sort((a, b) => daysBetween(a.date, out.date) - daysBetween(b.date, out.date))[0];
    if (match) ids.add(out.id).add(match.id);
  }
  return ids;
}

export const categorized = (store: Store) => {
  const rules = store.rules();
  const rows = store.all();
  const transfers = ownTransfers(rows);
  return rows.map((t) => {
    // a choice made for this exact transaction beats the transfer detection
    const chosen = rules.some((r) => r.match === t.id);
    return { ...t, category: transfers.has(t.id) && !chosen ? 'c11' : categorize(t, rules) };
  });
};

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const addMonth = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, lastDay))).toISOString().slice(0, 10);
};

/** Monthly payments: every gap is about a month and the amounts are close. Shaped like Bilance's answer. */
export function recurring(rows: ReturnType<typeof categorized>, today = new Date().toISOString().slice(0, 10)) {
  const groups = new Map<string, typeof rows>();
  for (const t of rows) {
    if (t.category === 'c11') continue;
    // card payments often carry a date or number after the name
    const name = t.payee.toLowerCase().replace(/[\s\d/*.:-]+$/, '').trim();
    const key = `${t.amount < 0 ? 'out' : 'in'}:${name}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  return [...groups.values()].flatMap((group) => {
    const list = [...group].sort((a, b) => a.date.localeCompare(b.date));
    const last = list[list.length - 1];
    const usual = median(list.map((t) => Math.abs(t.amount)));
    const monthly = list.length >= 2
      && list.slice(1).every((t, i) => { const gap = daysBetween(t.date, list[i].date); return gap >= 25 && gap <= 36; })
      && list.every((t) => Math.abs(Math.abs(t.amount) - usual) <= usual * 0.2)
      && daysBetween(today, last.date) <= 45; // older than that means it has stopped
    if (!monthly) return [];
    return [{
      title: last.payee,
      lastPayment: { transactionId: last.id, date: last.date, amount: last.amount },
      nextExpected: { date: addMonth(last.date), amount: last.amount },
      estimatedMonthlyCost: { amount: Math.abs(last.amount) },
    }];
  });
}

const cell = (value: string) => `"${value.replace(/"/g, '""')}"`;

export function toCsv(rows: ReturnType<typeof categorized>, dateFrom = ''): string {
  const lines = rows
    .filter((t) => t.date >= dateFrom)
    .map((t) => [t.id, t.date, t.date, t.payee, JSON.stringify([{ categoryId: t.category, value: t.amount }])].map(cell).join(','));
  return ['id,localDate,dateTime,title,splitParts', ...lines].join('\n');
}

/** One entry per salary period: from a salary up to the day before the next one. */
export function periods(rows: ReturnType<typeof categorized>, budgets: Record<string, number>) {
  const starts = [...new Set(rows.filter((t) => t.category === 'c08_01').map((t) => t.date))].sort();
  return starts.map((start, i) => {
    const next = starts[i + 1];
    const inside = rows.filter((t) => t.date >= start && (!next || t.date < next) && t.category !== 'c11');
    const spent: Record<string, number> = {};
    let income = 0;
    for (const t of inside) {
      if (t.category.startsWith('c08')) income += t.amount;
      else if (!t.category.startsWith('c07')) spent[t.category] = (spent[t.category] ?? 0) - t.amount;
    }
    // a budget on "c01" covers c01_01, c01_02 and so on; "c02+c13" is one budget for both
    const budgetStatus = Object.entries(budgets).map(([category, limit]) => {
      const used = Object.entries(spent)
        .filter(([c]) => category.split('+').some((part) => c === part || c.startsWith(`${part}_`)))
        .reduce((sum, [, v]) => sum + v, 0);
      return { category, limit, used, left: limit - used };
    });
    return { start, endsBefore: next ?? null, income, spent, budgets: budgetStatus };
  });
}
