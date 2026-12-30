import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeFrom } from './place';

test('a place is passed on', () => {
  assert.deepEqual(placeFrom({ city: 'São Paulo', region: 'SP', country: 'BR' }), { p_city: 'São Paulo', p_region: 'SP', p_country: 'BR' });
  assert.deepEqual(placeFrom({ city: null, region: null, country: 'US' }), { p_city: null, p_region: null, p_country: 'US' });
});

test('anything else is no place', () => {
  for (const said of [null, 'US', {}, { country: 'us' }, { country: null, city: 'Austin' }, { country: 'USA' }]) assert.equal(placeFrom(said), null);
  assert.deepEqual(placeFrom({ city: 7, region: 'x'.repeat(50), country: 'US' }), { p_city: null, p_region: 'x'.repeat(10), p_country: 'US' });
});
