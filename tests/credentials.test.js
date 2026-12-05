import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toAdminKey } from '../js/credentials.js';

test('username is trimmed and lower-cased, password kept as typed', () => {
  assert.equal(toAdminKey(' Ornek ', 'sifre'), 'ornek:sifre');
  assert.equal(toAdminKey('ornek', 'Sifre'), 'ornek:Sifre');
});

test('missing values do not throw', () => {
  assert.equal(toAdminKey(undefined, undefined), ':');
});
