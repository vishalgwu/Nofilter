import test from 'node:test';
import assert from 'node:assert/strict';
import { DailyBudget, KeyedDailyBudget, accessMode } from '../server/guard.js';

const DAY1 = Date.parse('2026-12-05T10:00:00Z');
const DAY1_LATE = Date.parse('2026-12-05T23:59:59Z');
const DAY2 = Date.parse('2026-12-06T00:00:01Z');

test('a daily budget allows up to its limit, then refuses without spending', () => {
  const b = new DailyBudget(3);
  assert.deepEqual([b.take(1, DAY1), b.take(1, DAY1), b.take(1, DAY1), b.take(1, DAY1)], [true, true, true, false]);
  assert.equal(b.left(DAY1), 0);
  assert.equal(b.used, 3, 'a refused request spends nothing');
});

test('a daily budget resets at midnight UTC, not before', () => {
  const b = new DailyBudget(2);
  b.take(2, DAY1);
  assert.equal(b.take(1, DAY1_LATE), false);
  assert.equal(b.take(1, DAY2), true);
  assert.equal(b.left(DAY2), 1);
});

test('a bigger spend only goes through if all of it fits (the mic spends 10 seconds at a time)', () => {
  const b = new DailyBudget(25);
  assert.equal(b.take(10, DAY1), true);
  assert.equal(b.take(10, DAY1), true);
  assert.equal(b.take(10, DAY1), false); // 5 left, 10 asked
  assert.equal(b.left(DAY1), 5);
});

test('an unlimited budget never refuses (local use)', () => {
  const b = new DailyBudget(Infinity);
  for (let i = 0; i < 1000; i++) assert.equal(b.take(1, DAY1), true);
});

test('each visitor has their own budget', () => {
  const k = new KeyedDailyBudget(2);
  assert.equal(k.take('1.1.1.1', 1, DAY1), true);
  assert.equal(k.take('1.1.1.1', 1, DAY1), true);
  assert.equal(k.take('1.1.1.1', 1, DAY1), false);
  assert.equal(k.take('2.2.2.2', 1, DAY1), true); // someone else is not affected
  assert.equal(k.left('2.2.2.2', DAY1), 1);
});

test('the visitor list cannot grow without bound', () => {
  const k = new KeyedDailyBudget(1, 100);
  for (let i = 0; i < 500; i++) k.take(`ip${i}`, 1, DAY1);
  assert.ok(k.map.size <= 100);
});

test('who may use the site', () => {
  assert.equal(accessMode({ publicHost: false }), 'open'); // your own computer
  assert.equal(accessMode({ publicHost: true }), 'locked'); // online with no decision made: safe default
  assert.equal(accessMode({ publicHost: true, publicDemo: true }), 'demo'); // online, open to everyone, with budgets
  assert.equal(accessMode({ publicHost: true, accessCode: 'x' }), 'code');
  assert.equal(accessMode({ publicHost: true, accessCode: 'x', publicDemo: true }), 'code'); // a code always wins
  assert.equal(accessMode({ publicHost: false, accessCode: 'x' }), 'code');
});

test('a failed attempt is refunded, so errors never use up the day', () => {
  const b = new DailyBudget(2);
  b.take(1, DAY1); b.take(1, DAY1);
  assert.equal(b.left(DAY1), 0);
  b.refund(1, DAY1);
  assert.equal(b.left(DAY1), 1);
  b.refund(5, DAY1);
  assert.equal(b.left(DAY1), 2, 'never more than the limit');
  const k = new KeyedDailyBudget(1);
  k.take('ip', 1, DAY1);
  k.refund('ip', 1, DAY1);
  assert.equal(k.take('ip', 1, DAY1), true);
});
