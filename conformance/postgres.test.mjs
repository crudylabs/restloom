import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createREST } from '../packages/core/dist/index.js';
import { postgres } from '../packages/postgres/dist/index.js';
import { examples, run } from './examples.mjs';
import { OPTIONS, PAGES, optionsFor } from './pages.mjs';

const require = createRequire(new URL('../packages/postgres/package.json', import.meta.url));
const { Pool } = require('pg');
const url = process.env.RESTLOOM_PG_URL;
const fixture = readFileSync(new URL('./fixtures/postgres.sql', import.meta.url), 'utf8');

let pool;
before(() => { if (url) pool = new Pool({ connectionString: url }); });
after(async () => { await pool?.end(); });

for (const page of PAGES) {
    describe(`postgres ${page}`, { skip: !url && 'RESTLOOM_PG_URL is not set' }, () => {
        let rest;
        before(async () => {
            await pool.query(fixture);
            const dialect = postgres(pool);
            rest = createREST({ db: dialect, ...optionsFor(dialect) });
        });
        for (const example of examples(new URL(`../docs/${page}`, import.meta.url).pathname)) {
            test(example.name, () => run(rest, example, assert));
        }
    });
}

describe('postgres procedures outside the exposed schemas', { skip: !url && 'RESTLOOM_PG_URL is not set' }, () => {
    test('a declared function is read even when only tables are exposed', async () => {
        await pool.query(fixture);
        const rest = createREST({ db: postgres(pool), expose: { tables: ['demo.tags'] }, procedures: { 'todos/{todo}/complete': { function: 'demo.complete_todo' } } });
        const res = await rest.handle({ method: 'POST', path: '/todos/3/complete', query: new URLSearchParams(), headers: {}, body: {}, context: undefined });
        assert.equal(res.status, 200);
        assert.equal(res.body, 3);
    });
});

describe('postgres arrays, regular expressions and GET procedures', { skip: !url && 'RESTLOOM_PG_URL is not set' }, () => {
    let rest;
    before(async () => {
        await pool.query(fixture);
        rest = createREST({ db: postgres(pool), expose: { schemas: ['demo'] }, procedures: { 'tags/{tag}/todos': { function: 'demo.todos_tagged', method: 'GET' } } });
    });
    const get = (path, qs = '') => rest.handle({ method: 'GET', path, query: new URLSearchParams(qs), headers: {}, context: undefined });

    test('array overlap, contains and contained by', async () => {
        assert.deepEqual((await get('/notes', 'select=id&labels=ov.{a,z}')).body, [{ id: 1 }, { id: 3 }]);
        assert.deepEqual((await get('/notes', 'select=id&labels=cs.{b}')).body, [{ id: 1 }, { id: 2 }]);
        assert.deepEqual((await get('/notes', 'select=id&labels=cd.{a,b,z}')).body, [{ id: 1 }, { id: 3 }]);
        assert.equal((await get('/todos', 'name=ov.{a}')).body.error, 'bad_operator');
    });

    test('regular expressions, with and without case', async () => {
        assert.deepEqual((await get('/users', 'select=id&name=imatch.^(ada|LINUS)$')).body, [{ id: 1 }, { id: 3 }]);
        assert.deepEqual((await get('/users', 'select=id&name=match.^(ada|LINUS)$')).body, []);
    });

    test('a GET procedure takes its arguments from the query and refuses POST', async () => {
        const rows = (await get('/tags/home/todos', 'select=ignored')).body;
        assert.equal(rows.error, 'unknown_argument');
        assert.deepEqual((await get('/tags/home/todos')).body.map((r) => r.id), [2, 4]);
        const post = await rest.handle({ method: 'POST', path: '/tags/home/todos', query: new URLSearchParams(), headers: {}, body: {}, context: undefined });
        assert.equal(post.status, 405);
    });
});

describe('postgres deletes a reader can see but not remove', { skip: !url && 'RESTLOOM_PG_URL is not set' }, () => {
    let rest;
    before(async () => {
        await pool.query(fixture);
        await pool.query(`CREATE FUNCTION demo.keep_ferns() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN IF OLD.title LIKE '%ferns%' THEN RETURN NULL; END IF; RETURN OLD; END $$;
            CREATE TRIGGER keep_ferns BEFORE DELETE ON demo.steps FOR EACH ROW EXECUTE FUNCTION demo.keep_ferns();`);
        rest = createREST({ db: postgres(pool), ...OPTIONS });
    });
    const del = (qs) => rest.handle({ method: 'DELETE', path: '/steps', query: new URLSearchParams(qs), headers: { prefer: 'return=representation' }, context: undefined });

    test('a bulk delete answers only the rows it removed, even when the select leaves out the key', async () => {
        const res = await del('todo_id=eq.1&select=title');
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, [{ title: 'Buy a watering can' }]);
        const left = await pool.query('SELECT title FROM demo.steps WHERE todo_id = 1');
        assert.deepEqual(left.rows, [{ title: 'Water the ferns' }]);
    });
});
