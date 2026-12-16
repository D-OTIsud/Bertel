// Never import or launch apply.cjs. Its entire environment here is synthetic.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'apply.cjs'), 'utf8');
const fixture = file => fs.readFileSync(path.resolve(__dirname, '../../Base de donnée DLL et API', file), 'utf8');
async function simulate(argv, sql = '', program = source) {
  const events = [], out = [], errors = [];
  const process = {argv:['node','runner',...argv],env:{},exitCode:0,cwd:()=>'/fake'};
  const modules = new Map([
    ['path',{resolve:()=>'/fake/.env.schemaspy'}],
    ['fs',{
      existsSync: name=>{ events.push('exists'); assert.equal(name,'/fake/.env.schemaspy'); return true; },
      readFileSync: name=>{
        events.push('read');
        if (name === '/fake/.env.schemaspy') return 'PGHOST=mock';
        assert.equal(name,'inert.sql'); return sql;
      },
    }],
    ['pg',{Client:class {
      constructor(){events.push('client');}
      on() {}
      async connect(){events.push('connect');}
      async query(text){events.push(['query',text]);}
      async end(){events.push('end');}
    }}],
  ]);
  const stop = {};
  process.exit = code=>{ process.exitCode = code; throw stop; };
  const requireFake = name=>{
    events.push('require:'+name);
    if (!modules.has(name)) throw new Error('module outside fixture');
    return modules.get(name);
  };
  const context = {require:requireFake,process,console:{
    log:(...args)=>out.push(args.join(' ')),error:(...args)=>errors.push(args.join(' ')),
  }};
  try { await vm.runInNewContext(program,context,{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}}); }
  catch (error) {if (error !== stop) throw error;}
  return {code:process.exitCode,events,out,errors};
}

test('fixture rejects host imports and file reads and replaces pg before module evaluation', async()=>{
  await assert.rejects(simulate([], '', "require('net')"),/outside fixture/);
  await assert.rejects(simulate([], '', "require('fs').readFileSync('.env.schemaspy')"),assert.AssertionError);
  const fake=await simulate([], '', "new (require('pg').Client)()");
  assert.deepEqual(fake.events,['require:pg','client']);
});

async function refused(argv, sql) {
  const result=await simulate(argv, sql);
  assert.equal(result.code,2);
  assert.deepEqual(result.events,[]);
  assert.deepEqual(result.out,[]);
  assert.match(result.errors.join(' '),/disposable|jetable/i);
  assert.doesNotMatch(result.errors.join(' '),/\b(?:OK|APPLIQUE)\b/i);
}
test('retired dry run always refuses before I/O, even if a script contains no COMMIT',async()=>{
  for(const sql of [
    '', 'INSERT INTO sentinel VALUES (1)', 'CREATE TABLE sentinel(i int)',
    'BEGIN;\nCOMMIT;\nBEGIN;\nCOMMIT;', 'begin; commit;', '-- comment\nCOMMIT;', 'DO $$ BEGIN NULL; END $$;',
    '\\ir x.sql\n\\set var 2\n\\copy sentinel FROM stdin',
    ...['migration_test_org_seed.sql','migration_actor_channel_visibility.sql',
      'migration_search_objects_by_name.sql','tests/test_list_feature_notifications.sql'].map(fixture),
  ]) await refused(['inert.sql','--dry-run'],sql);
});
// Each example must be rejected on argv alone, even for an authored rollback.
for (const [label, sql] of [
  ['three transaction blocks', 'BEGIN;\nCOMMIT;\nBEGIN;\nCOMMIT;\nBEGIN;\nCOMMIT;'],
  ['an authored rollback', 'BEGIN;\nSELECT 1;\nROLLBACK;'],
  ['an unwrapped function', 'CREATE FUNCTION sentinel() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;'],
  ['a mixed-case commit', 'BEGIN;\ncOmMiT;'],
  ['an inline commit', 'BEGIN; SELECT 1; COMMIT;'],
  ['a commit line inside a comment', '/*\nCOMMIT;\n*/'],
  ['a commit line inside dollar-quoted function text', 'CREATE FUNCTION sentinel() RETURNS text LANGUAGE sql AS $fn$\nSELECT $literal$\nCOMMIT;\n$literal$\n$fn$;'],
  ['a psql include', '\\ir x.sql'],
  ['a psql variable', '\\set var 2'],
  ['a psql copy', '\\copy sentinel FROM stdin'],
]) {
  test('refuses rehearsal before I/O for ' + label, () => refused(['inert.sql','--dry-run'],sql));
}
test('refuses a single non-SQL path before I/O', () => refused(['inert.txt']));
test('refuse missing, reversed, repeated, misspelled and extra arguments',async()=>{
  for (const argv of [[],[''],['  '],['--dry-run'],['--dry-run','inert.sql'],['--dryrun'],
    ['--dry-run=false'],['--flag.sql'],['-f'],['inert.sql','--dry-run','--dry-run'],
    ['inert.sql','--dry-run=false'],['inert.sql','--dry-rum'],['inert.sql','other.sql']]) await refused(argv);
});
test('a single ordinary file reaches exactly one fake query and closes the client',async()=>{
  const r=await simulate(['inert.sql'],'BEGIN;\nCOMMIT;');
  assert.equal(r.code,0);
  assert.equal(r.events.filter(Array.isArray).length,1);
  assert.deepEqual(r.events.slice(-4),['client','connect',['query','BEGIN;\nCOMMIT;'],'end']);
  assert.deepEqual(r.out,['APPLIQUE']);
});
