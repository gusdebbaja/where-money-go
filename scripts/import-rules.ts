// Usage: npx tsx scripts/import-rules.ts data/bilance-categories.json
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openStore } from '../server/bank/store';

const { rules, budgets } = JSON.parse(readFileSync(process.argv[2], 'utf8')) as {
  rules: { match: string; category: string }[];
  budgets?: Record<string, number>;
};
const store = openStore(fileURLToPath(new URL('../data/bank.db', import.meta.url)));
for (const rule of rules) store.setRule(rule.match, rule.category);
console.log(`Imported ${rules.length} category rules.`);
if (budgets) {
  store.set('budgets', budgets);
  console.log(`Imported ${Object.keys(budgets).length} budgets.`);
}
