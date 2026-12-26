import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount } from '../src/utils/parseAmount';

test('reads Swedish and English amount formats', () => {
  for (const raw of ['-1234,50', '-1 234,50', '-1.234,50', '-1,234.50', '−1 234,50']) {
    assert.equal(parseAmount(raw), -1234.5, raw);
  }
  assert.equal(parseAmount('48 536,00'), 48536);
  assert.equal(parseAmount('1.500'), 1500);
});

test('returns NaN for missing amounts', () => {
  assert.ok(Number.isNaN(parseAmount('')));
  assert.ok(Number.isNaN(parseAmount(undefined)));
});
