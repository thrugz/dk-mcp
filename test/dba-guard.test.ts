import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceStats } from '../src/modules/dba/price.js';
import { toListing } from '../src/modules/dba/search.js';

const ads = (...prices: number[]) =>
  prices.map((amount, i) => toListing({ id: String(i + 1), heading: 'Test', price: { amount } }));

test('one or two observations cannot support an estimate', () => {
  assert.equal(priceStats(ads(100)), undefined);
  assert.equal(priceStats(ads(100, 200)), undefined);
});

test('filtering invalid prices and extremes cannot restore rejected observations', () => {
  assert.equal(priceStats(ads(100, 200, 0, 123456789, 90000)), undefined);
  assert.equal(priceStats(ads(100, 200, 300, 90000))?.median, 200);
});

test('a wanted listing cannot help reach the minimum sample', () => {
  const rows = ads(100, 200, 300);
  rows[2]!.tradeType = 'Købes';
  assert.equal(priceStats(rows), undefined);
});

test('an even sample retains half a krone in the median', () => {
  assert.equal(priceStats(ads(100, 200, 201, 300))?.median, 200.5);
});
