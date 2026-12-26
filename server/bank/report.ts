import type { BankTransaction, Store } from './store';

/** Category ids match Bilance's, so the existing dashboard can read this data unchanged. */
export const CATEGORY_HELP =
  'c01_01 groceries, c01_02 restaurant, c01_03 alcohol/tobacco, c01_04 delivery, c01_05 coffee, c02 shopping, ' +
  'c03_01 rent, c04 transport, c06_03 loan, c07 savings, c08_01 salary, c08 other income, c10 uncategorised, ' +
  'c11 own transfer (left out), c12 health, c13 kids';

const DEFAULTS: [RegExp, string][] = [
  [/\b(ica|willys|coop|hemk[öo]p|lidl)\b/i, 'c01_01'],
  [/systembolaget/i, 'c01_03'],
  [/espresso house|waynes/i, 'c01_05'],
  [/foodora|wolt|uber ?eats/i, 'c01_04'],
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

export const categorized = (store: Store) => {
  const rules = store.rules();
  return store.all().map((t) => ({ ...t, category: categorize(t, rules) }));
};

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
    // a budget on "c01" covers c01_01, c01_02 and so on
    const budgetStatus = Object.entries(budgets).map(([category, limit]) => {
      const used = Object.entries(spent)
        .filter(([c]) => c === category || c.startsWith(`${category}_`))
        .reduce((sum, [, v]) => sum + v, 0);
      return { category, limit, used, left: limit - used };
    });
    return { start, endsBefore: next ?? null, income, spent, budgets: budgetStatus };
  });
}
