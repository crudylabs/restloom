import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapError } from '../dist/errors.js';

test('a delete blocked by a RESTRICT foreign key is a conflict, not a server error', () => {
    const e = mapError({ code: '23001' });
    assert.equal(e?.status, 409);
    assert.equal(e?.code, 'still_referenced');
});
