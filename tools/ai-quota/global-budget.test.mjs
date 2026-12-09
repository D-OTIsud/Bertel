import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

const dsn = process.env.AI_BUDGET_TEST_DB_URL;
assert.equal(process.env.AI_BUDGET_DISPOSABLE, 'true', 'explicit disposable database required');
const url = new URL(dsn);
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
assert.equal(url.pathname, '/bertel_budget_test', 'dedicated disposable budget database only');

class Session {
  constructor() {
    this.pending = []; this.buffer = ''; this.lines = []; this.seq = 0;
    this.child = spawn(process.env.AI_BUDGET_PSQL ?? 'psql', [dsn, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], { windowsHide: true });
    this.child.stdout.on('data', chunk => {
      this.buffer += chunk.toString(); let i;
      while ((i = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, i).replace(/\r$/, ''); this.buffer = this.buffer.slice(i + 1);
        if (this.pending[0] && line === this.pending[0].marker) {
          this.pending.shift().resolve(this.lines.join('\n')); this.lines = [];
        } else if (line) this.lines.push(line);
      }
    });
    let errors = '';
    this.child.stderr.on('data', chunk => { errors += chunk.toString(); });
    this.child.on('error', error => this.pending.splice(0).forEach(item => item.reject(error)));
    this.child.on('exit', code => this.pending.splice(0).forEach(item => item.reject(new Error(`psql ${code}: ${errors}`))));
  }
  query(sql) {
    if (this.child.exitCode !== null) return Promise.reject(new Error('psql session ended'));
    return new Promise((resolve, reject) => {
      const marker = `__budget_${++this.seq}__`;
      this.pending.push({ marker, resolve, reject }); this.child.stdin.write(`${sql};\n\\echo ${marker}\n`);
    });
  }
  close() { this.child.stdin.end('\\q\n'); }
}

test('real PostgreSQL global ceiling, concurrent workers, restart, exact reconciliation and service-only grants', { timeout: 180000 }, async (t) => {
  const admin = new Session(), holder = new Session(), first = new Session(), second = new Session();
  t.signal.addEventListener('abort', () => [admin, holder, first, second].forEach(worker => worker.child.kill()));
  const reserve = (session, id = randomUUID(), bytes = 100) => session.query(`SELECT api.reserve_ai_budget('${id}','https://synthetic.invalid/v1','synthetic',${bytes},1,256)`).then(JSON.parse);
  try {
    await admin.query('TRUNCATE internal.ai_budget_reservation,internal.ai_budget_day,internal.ai_budget_model,internal.ai_budget_config');
    for (const worker of [holder, first, second]) await worker.query('SET ROLE service_role');
    assert.equal(await first.query('SELECT current_user'), 'service_role');
    assert.equal((await reserve(first)).reason, 'unavailable');
    assert.equal(await first.query(`DO $guard$ BEGIN
      BEGIN INSERT INTO internal.ai_budget_config VALUES(true,true,150,'Invalid/BertelTimezone',0.5);
      EXCEPTION WHEN invalid_parameter_value THEN RETURN; END;
      RAISE EXCEPTION 'invalid initial timezone unexpectedly allowed' USING ERRCODE='check_violation';
      END $guard$; SELECT count(*) FROM internal.ai_budget_config`), '0', 'invalid initial configuration cannot be installed');
    await admin.query(`INSERT INTO internal.ai_budget_config VALUES(true,true,150,'UTC',0.5);
      INSERT INTO internal.ai_budget_model(provider,model,max_input_bytes,max_images,max_output_tokens,max_cost_microusd,pricing_version,valid_until,usage_complete,input_microusd_per_million,output_microusd_per_million)
      VALUES('https://synthetic.invalid/v1','synthetic',1000,1,256,100,'synthetic-v1',clock_timestamp()+interval '1 hour',true,1000000,1000000)`);
    assert.equal(await first.query(`DO $guard$ BEGIN
      BEGIN UPDATE internal.ai_budget_config SET timezone='Invalid/BertelTimezone';
      EXCEPTION WHEN invalid_parameter_value THEN RETURN; END;
      RAISE EXCEPTION 'invalid timezone update unexpectedly allowed' USING ERRCODE='check_violation';
      END $guard$; SELECT timezone FROM internal.ai_budget_config`), 'UTC', 'invalid timezone update is rejected before the first reservation');
    assert.equal(await first.query(`UPDATE internal.ai_budget_config SET enabled=false; UPDATE internal.ai_budget_config SET enabled=true; SELECT timezone FROM internal.ai_budget_config`), 'UTC', 'ordinary configuration updates retain a valid initial timezone');
    assert.equal((await reserve(first, randomUUID(), 1001)).reason, 'unbounded');
    assert.equal(JSON.parse(await first.query(`SELECT api.reserve_ai_budget('${randomUUID()}','https://synthetic.invalid/v1','unknown',100,1,256)`)).reason, 'unbounded');
    assert.equal(JSON.parse(await first.query(`SELECT api.reserve_ai_budget('${randomUUID()}','https://synthetic.invalid/v1','synthetic',100,2,256)`)).reason, 'unbounded');
    assert.equal(JSON.parse(await first.query(`SELECT api.reserve_ai_budget('${randomUUID()}','https://synthetic.invalid/v1','synthetic',100,1,257)`)).reason, 'unbounded');
    const ids = [randomUUID(), randomUUID()];
    const pids = await Promise.all([first, second].map(worker => worker.query('SELECT pg_backend_pid()')));
    await holder.query('BEGIN; SELECT singleton FROM internal.ai_budget_config FOR UPDATE');
    const pending = [reserve(first, ids[0]), reserve(second, ids[1])];
    let observed = false;
    for (let n = 0; n < 100; n++) {
      if (await admin.query(`SELECT count(*) FROM pg_stat_activity WHERE pid IN (${pids.join(',')}) AND wait_event_type='Lock'`) === '2') { observed = true; break; }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(observed, true, 'observe two real independent backends waiting on the global lock');
    await holder.query('COMMIT');
    const outcomes = await Promise.all(pending);
    assert.equal(outcomes.filter(item => item.allowed).length, 1);
    assert.equal(outcomes.filter(item => item.reason === 'exhausted').length, 1);
    assert.equal(outcomes.find(item => item.allowed).alert, true);
    assert.equal(await admin.query('SELECT sum(charged_microusd) FROM internal.ai_budget_day'), '100');
    assert.equal(await admin.query(`DO $guard$ BEGIN
      BEGIN UPDATE internal.ai_budget_config SET timezone='Pacific/Kiritimati';
      EXCEPTION WHEN raise_exception THEN RETURN; END;
      RAISE EXCEPTION 'timezone switch unexpectedly allowed' USING ERRCODE='check_violation';
      END $guard$; SELECT timezone FROM internal.ai_budget_config`), 'UTC', 'timezone cannot reset the daily allowance');
    const accepted = ids[outcomes.findIndex(item => item.allowed)];
    assert.equal((await reserve(first, accepted)).reason, 'unavailable', 'replay cannot authorize a second physical fetch');
    const restarted = new Session();
    try { await restarted.query('SET ROLE service_role'); assert.equal((await reserve(restarted)).reason, 'exhausted'); }
    finally { restarted.close(); }
    assert.equal(await first.query(`SELECT api.reconcile_ai_budget('${accepted}',10,10)`), 't');
    assert.equal(await first.query(`SELECT api.reconcile_ai_budget('${accepted}',10,10)`), 't');
    assert.equal(await first.query(`SELECT api.reconcile_ai_budget('${accepted}',1,1)`), 'f');
    assert.equal(await admin.query('SELECT sum(charged_microusd) FROM internal.ai_budget_day'), '20', 'idempotent refund to original day');
    const uncertain = randomUUID();
    assert.equal((await reserve(second, uncertain)).allowed, true);
    assert.equal(await admin.query('SELECT sum(charged_microusd) FROM internal.ai_budget_day'), '120', 'unreconciled/ambiguous reservation is never expired');
    await admin.query(`UPDATE internal.ai_budget_model SET valid_until=clock_timestamp()-interval '1 second'`);
    assert.equal((await reserve(first)).reason, 'unbounded');
    await admin.query(`UPDATE internal.ai_budget_model SET valid_until=clock_timestamp()+interval '1 hour'`);
    assert.equal(await first.query(`SELECT api.reconcile_ai_budget('${uncertain}',101,1)`), 'f', 'bad certificate closes all further admission');
    assert.equal((await reserve(first)).reason, 'unavailable');
    assert.equal(await admin.query('SELECT sum(charged_microusd) FROM internal.ai_budget_day'), '120');
    await admin.query(`INSERT INTO internal.ai_budget_day(day,timezone,charged_microusd) VALUES(current_date-1,'UTC',100);
      UPDATE internal.ai_budget_reservation SET day=current_date-1 WHERE id='${uncertain}';
      UPDATE internal.ai_budget_day SET charged_microusd=20 WHERE day=current_date AND timezone='UTC'`);
    assert.equal(await first.query(`SELECT api.reconcile_ai_budget('${uncertain}',10,10)`), 't');
    assert.equal(await admin.query(`SELECT charged_microusd FROM internal.ai_budget_day WHERE day=current_date-1 AND timezone='UTC'`), '20');
    assert.equal(await admin.query(`SELECT charged_microusd FROM internal.ai_budget_day WHERE day=current_date AND timezone='UTC'`), '20', 'late reconciliation changes only original day');
    for (const role of ['anon', 'authenticated']) {
      assert.equal(await admin.query(`SELECT has_function_privilege('${role}','api.reserve_ai_budget(uuid,text,text,integer,integer,integer)','execute') OR has_function_privilege('${role}','api.reconcile_ai_budget(uuid,bigint,bigint)','execute')`), 'f');
      assert.equal(await admin.query(`SELECT has_table_privilege('${role}','internal.ai_budget_config','select,insert,update,delete') OR has_table_privilege('${role}','internal.ai_budget_reservation','select,insert,update,delete')`), 'f');
    }
  } finally { await holder.query('ROLLBACK').catch(() => {}); [admin, holder, first, second].forEach(worker => worker.close()); }
});
