import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildResources } from '../dist/resources.js';
import { bodyRows } from '../dist/grammar/body.js';

const col = (name, type = 'text') => ({ name, type, nativeType: type, nullable: true, generated: false });
const resource = buildResources({
    functions: [],
    tables: [{ schema: 'demo', name: 'guests', kind: 'table', primaryKey: ['id'], columns: [col('id', 'integer'), col('label'), col('allergies', 'array')], foreignKeys: [] }],
}, { db: null, expose: { schemas: ['demo'] }, write: true }).get('guests');

const code = (f) => { try { f(); return null; } catch (e) { return e.code; } };

test('an array column takes a JSON array of scalars, bound as an array', () => {
    const [row] = bodyRows(resource, { label: 'Lea', allergies: ['milk', 'egg'] }, 'create', 10);
    assert.deepEqual(row.get('allergies'), ['milk', 'egg']);
    assert.deepEqual(bodyRows(resource, { allergies: [] }, 'create', 10)[0].get('allergies'), []);
});

test('an array column still takes the database array text, and refuses anything else', () => {
    assert.equal(bodyRows(resource, { allergies: '{milk}' }, 'create', 10)[0].get('allergies'), '{milk}');
    assert.equal(code(() => bodyRows(resource, { allergies: [{ a: 1 }] }, 'create', 10)), 'invalid_value');
    assert.equal(code(() => bodyRows(resource, { allergies: 3 }, 'create', 10)), 'invalid_value');
});
