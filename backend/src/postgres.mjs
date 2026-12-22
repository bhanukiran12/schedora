import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';
import { EMAIL_REPORT_COLUMNS, EMAIL_REPORT_TABLES, ENQUIRY_FEED_INDEXES, FORM_ASSET_TABLES, FORM_THEME_TABLES, RESPONDENT_TABLES, SESSION_OFFER_TABLES, FORMS_V5_COLUMNS, FORMS_V5_TABLES, MONITORING_TABLES, ONBOARDING_TABLES, postgresSchema, postgresUpgrade, TASK_ASSIGNEE_INDEXES, VIDEO_TABLES } from './postgres-sql.mjs';
import { openDatabase } from './db.mjs';

export function openPostgres(connectionString, { ca, schemaName = 'schedora' } = {}) {
  if (!/^schedora(?:_test_[a-z0-9]+)?$/.test(schemaName)) throw new Error('Invalid Schedora database schema.');
  const template = openDatabase(':memory:');
  let schema;
  let upgrades;
  try {
    const tables = template.all("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations'");
    const indexes = template.all("SELECT name, tbl_name, sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL");
    // Tables added after the first PostgreSQL release are created by versioned upgrade steps, the
    // same way for new and existing databases.
    const later = [...VIDEO_TABLES, ...FORMS_V5_TABLES, ...MONITORING_TABLES, ...EMAIL_REPORT_TABLES, ...ONBOARDING_TABLES, ...FORM_ASSET_TABLES, ...SESSION_OFFER_TABLES, ...FORM_THEME_TABLES, ...RESPONDENT_TABLES];
    schema = postgresSchema(tables.filter(table => !later.includes(table.name)), indexes.filter(index => !later.includes(index.tbl_name)));
    upgrades = [{ name: 'postgres_v4_meet_video', statements: postgresUpgrade(tables.filter(table => VIDEO_TABLES.includes(table.name)), indexes.filter(index => VIDEO_TABLES.includes(index.tbl_name)), [
      "CREATE FUNCTION credit_ledger_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'credit_ledger_immutable'; END $$",
      'CREATE TRIGGER credit_ledger_no_update BEFORE UPDATE ON credit_ledger FOR EACH ROW EXECUTE FUNCTION credit_ledger_immutable()'
    ]) }, { name: 'postgres_v5_forms_reliability', statements: [...FORMS_V5_COLUMNS,
      ...postgresUpgrade(tables.filter(table => FORMS_V5_TABLES.includes(table.name)), indexes.filter(index => FORMS_V5_TABLES.includes(index.tbl_name)))] },
      { name: 'postgres_v6_email_transport', statements: ['ALTER TABLE emails ADD COLUMN IF NOT EXISTS accepted_transport TEXT'] },
      { name: 'postgres_v7_monitoring', statements: postgresUpgrade(tables.filter(table => MONITORING_TABLES.includes(table.name)), indexes.filter(index => MONITORING_TABLES.includes(index.tbl_name))) },
      { name: 'postgres_v8_email_delivery_reports', statements: [...EMAIL_REPORT_COLUMNS,
        ...postgresUpgrade(tables.filter(table => EMAIL_REPORT_TABLES.includes(table.name)), indexes.filter(index => EMAIL_REPORT_TABLES.includes(index.tbl_name)))] },
      { name: 'postgres_v9_enquiry_feed', statements: ENQUIRY_FEED_INDEXES },
      { name: 'postgres_v10_task_deadlines', statements: TASK_ASSIGNEE_INDEXES },
      { name: 'postgres_v11_live_onboarding', statements: postgresUpgrade(tables.filter(table => ONBOARDING_TABLES.includes(table.name)), indexes.filter(index => ONBOARDING_TABLES.includes(index.tbl_name))) },
      { name: 'postgres_v12_calendar_success', statements: ['ALTER TABLE calendar_connections ADD COLUMN IF NOT EXISTS last_success_at BIGINT'] },
      { name: 'postgres_v13_form_assets', statements: postgresUpgrade(tables.filter(table => FORM_ASSET_TABLES.includes(table.name)), indexes.filter(index => FORM_ASSET_TABLES.includes(index.tbl_name))) },
      { name: 'postgres_v14_session_offers', statements: postgresUpgrade(tables.filter(table => SESSION_OFFER_TABLES.includes(table.name)), indexes.filter(index => SESSION_OFFER_TABLES.includes(index.tbl_name))) },
      { name: 'postgres_v15_form_themes', statements: postgresUpgrade(tables.filter(table => FORM_THEME_TABLES.includes(table.name)), indexes.filter(index => FORM_THEME_TABLES.includes(index.tbl_name))) },
      { name: 'postgres_v16_response_attribution', statements: ['ALTER TABLE responses ADD COLUMN IF NOT EXISTS attribution TEXT'] },
      { name: 'postgres_v17_respondent_signin', statements: ["ALTER TABLE forms ADD COLUMN IF NOT EXISTS access TEXT NOT NULL DEFAULT 'public'", 'ALTER TABLE responses ADD COLUMN IF NOT EXISTS respondent TEXT',
        ...postgresUpgrade(tables.filter(table => RESPONDENT_TABLES.includes(table.name)), indexes.filter(index => RESPONDENT_TABLES.includes(index.tbl_name)))] },
      { name: 'postgres_v18_booking_approval', statements: ['ALTER TABLE event_types ADD COLUMN IF NOT EXISTS requires_approval INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE event_types ADD COLUMN IF NOT EXISTS approval_hours INTEGER NOT NULL DEFAULT 48',
        "ALTER TABLE bookings ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'none' CHECK (approval_status IN ('none', 'requested', 'approved', 'declined', 'expired'))",
        'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS decided_at BIGINT', 'ALTER TABLE bookings ADD COLUMN IF NOT EXISTS decided_by TEXT',
        "CREATE INDEX IF NOT EXISTS bookings_requests ON bookings (workspace_id, approval_status, hold_expires_at) WHERE approval_status = 'requested'"] }];
  } finally { template.close(); }
  const { port1, port2 } = new MessageChannel();
  const state = new SharedArrayBuffer(4);
  const signal = new Int32Array(state);
  const worker = new Worker(new URL('./postgres-worker.mjs', import.meta.url), { workerData: { port: port2, state, connectionString, ca, schemaName, upgrades }, transferList: [port2], execArgv: [] });
  worker.unref();
  worker.on('error', () => {});
  let closed = false;
  function call(request) {
    if (closed) throw new Error('PostgreSQL connection is closed.');
    Atomics.store(signal, 0, 0);
    port1.postMessage(request);
    if (Atomics.wait(signal, 0, 0, 45000) === 'timed-out') {
      closed = true; worker.terminate(); port1.close();
      throw new Error('PostgreSQL request timed out; connection closed. Check the database before retrying writes.');
    }
    const response = receiveMessageOnPort(port1)?.message;
    if (!response) throw new Error('PostgreSQL worker returned no response.');
    if (response.error) throw Object.assign(new Error(response.error.message), { code: response.error.code });
    return response.result;
  }
  try { call({ operation: 'init', schema }); }
  catch (error) { closed = true; worker.terminate(); port1.close(); throw error; }
  let depth = 0;
  const query = (sql, params = []) => call({ operation: 'query', sql, params });
  return {
    dialect: 'postgres',
    get: (sql, ...params) => query(sql, params).rows[0],
    all: (sql, ...params) => query(sql, params).rows,
    run: (sql, ...params) => ({ changes: query(sql, params).changes }),
    exec: sql => query(sql),
    transaction(fn) {
      const previousDepth = depth;
      const savepoint = 'sp' + previousDepth;
      query(previousDepth === 0 ? 'BEGIN' : 'SAVEPOINT ' + savepoint);
      depth = previousDepth + 1;
      try {
        if (previousDepth === 0) query('SELECT pg_advisory_xact_lock(724516, 2)');
        const result = fn();
        if (result && typeof result.then === 'function') throw new Error('Database transaction callbacks must be synchronous.');
        query(previousDepth === 0 ? 'COMMIT' : 'RELEASE SAVEPOINT ' + savepoint);
        return result;
      } catch (error) {
        try {
          if (previousDepth === 0) query('ROLLBACK');
          else { query('ROLLBACK TO SAVEPOINT ' + savepoint); query('RELEASE SAVEPOINT ' + savepoint); }
        } catch {}
        throw error;
      } finally { depth = previousDepth; }
    },
    close() { if (!closed) { try { call({ operation: 'close' }); } finally { closed = true; worker.terminate(); port1.close(); } } }
  };
}
