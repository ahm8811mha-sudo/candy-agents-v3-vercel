#!/usr/bin/env node
/**
 * Applies the reviewed migrations listed in supabase/release-migrations.json to
 * the production database during the Vercel production build, then proves them
 * with the rollback-only suites against that same database. Migrations that
 * reached that database by hand join its ledger once a rolled-back replay
 * shows their schema is there (lib/release/migrationReplay.mjs).
 *
 * Why the build: production's database credentials live only in Vercel.
 * Nothing else that runs this repository can reach the database (the GitHub
 * verification secrets are unset, the Supabase connector holds another
 * account). A failed migration or suite fails the build, so code that needs
 * the new schema never goes live without it, and the deployment already
 * serving keeps serving.
 *
 * Only a production build of main runs it. Preview builds use the same
 * database and must never change it.
 *
 * usage: node scripts/release-migrations.mjs --preflight          (Vercel build, before the build)
 *        node scripts/release-migrations.mjs --release            (Vercel build)
 *        node scripts/release-migrations.mjs --local --url <url>  (throwaway db)
 */

import pg from "pg";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { diffMigrationChain, versionFromFilename } from "../lib/release/migrationChain.mjs";
import { ReplayLeftChanges, repairLedgerByReplay } from "../lib/release/migrationReplay.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const LOCK_KEY = "orvanta-release-migrations";

/** Every migration file, in the order the chain applies them. */
export function loadChain(directory = "supabase/migrations") {
  return readdirSync(join(root, directory))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((file) => ({ file, sql: read(join(directory, file)) }));
}

export function releaseGate(env) {
  if (env.VERCEL !== "1") return { run: false, reason: "not a Vercel build" };
  if (env.VERCEL_ENV !== "production") return { run: false, reason: `a ${env.VERCEL_ENV || "unknown"} build shares the production database and never changes it` };
  if (env.VERCEL_GIT_COMMIT_REF !== "main") return { run: false, reason: `production build of ${env.VERCEL_GIT_COMMIT_REF || "an unknown branch"}, not main` };
  return { run: true, reason: "production build of main" };
}

/**
 * Every configured connection, session ones first. A direct session address
 * can be IPv6-only and unreachable from a build machine; the pooled one then
 * still works, because everything here runs inside single transactions.
 */
export function databaseUrls(env) {
  const candidates = [
    ["session", env.ORVANTA_POSTGRES_URL_NON_POOLING],
    ["session", env.POSTGRES_URL_NON_POOLING],
    ["pooled", env.ORVANTA_POSTGRES_URL],
    ["pooled", env.POSTGRES_URL],
  ];
  const seen = new Set();
  return candidates
    .map(([kind, url]) => ({ kind, url: String(url || "").trim() }))
    .filter(({ url }) => url && !seen.has(url) && seen.add(url));
}

export function databaseUrl(env) {
  return databaseUrls(env)[0]?.url || "";
}

/**
 * Supabase presents a certificate from its own authority, which node-postgres
 * would reject under `sslmode=require` (it means verify-full there). The
 * connection stays encrypted; the authority is not pinned.
 */
export function connectionConfig(url, { local = false } = {}) {
  const parsed = new URL(url);
  parsed.searchParams.delete("sslmode");
  parsed.searchParams.delete("supa");
  return {
    connectionString: parsed.toString(),
    ssl: local ? false : { rejectUnauthorized: false },
    application_name: "orvanta-release-migrations",
    connectionTimeoutMillis: 20_000,
    statement_timeout: 120_000,
  };
}

/** psql meta-commands (`\set …`) mean nothing to the server. */
export function stripPsqlMeta(sql) {
  return sql.split("\n").filter((line) => !line.trimStart().startsWith("\\")).join("\n");
}

/** The same rule Production Verification enforces before touching production. */
export function assertRollbackOnly(name, sql) {
  const lines = sql.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("--"));
  if (lines.at(-1) !== "rollback;") throw new Error(`${name} does not end with rollback; refusing to run it`);
}

export function loadManifest(text = read("supabase/release-migrations.json")) {
  const manifest = JSON.parse(text);
  const migrations = manifest.migrations.map((file) => {
    const version = versionFromFilename(file);
    if (!version) throw new Error(`${file} has no version prefix`);
    return { file, version, name: file.replace(/^\d+_/, "").replace(/\.sql$/, "") };
  });
  return { migrations, suites: manifest.suites };
}

const POSTURE = `
with objects as (
  select c.oid, n.nspname, c.relname, c.relkind, c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
), reachable as (
  select o.relname, o.relname like 'gov\\_%' as document
  from objects o
  where (has_table_privilege('anon', o.oid, 'SELECT,INSERT,UPDATE,DELETE')
         or has_table_privilege('authenticated', o.oid, 'SELECT,INSERT,UPDATE,DELETE'))
    and (
      o.relkind not in ('r', 'p')
      or not o.relrowsecurity
      or exists (
        select 1 from pg_policies p
        where p.schemaname = 'public' and p.tablename = o.relname
          and p.roles && array['anon', 'authenticated', 'public']::name[]
          and coalesce(p.qual, p.with_check, 'true') <> 'false'
      )
    )
)
select
  (select count(*) from objects where relname like 'gov\\_%' and relkind in ('r', 'p')) as document_tables,
  coalesce((select string_agg(relname, ', ' order by relname) from reachable where document), '') as documents_reachable_by_clients,
  coalesce((select string_agg(relname, ', ' order by relname) from reachable where not document), '') as other_tables_reachable_by_clients,
  case when to_regclass('storage.objects') is null then 0 else (
    select count(*) from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and roles && array['anon', 'authenticated', 'public']::name[]
      and (coalesce(qual, '') || coalesce(with_check, '')) like '%government-documents%'
  ) end as document_storage_client_policies,
  (select count(*) from objects where relkind in ('r', 'p') and not relrowsecurity) as tables_without_rls,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
      and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  ) as owner_rights_functions_clients_can_run
`;

async function posture(client, label, log) {
  const { rows: [row] } = await client.query(POSTURE);
  log(`[${label}] gov_ tables: ${row.document_tables}`);
  log(`[${label}] document tables or views a client role can reach: ${row.documents_reachable_by_clients || "none"}`);
  log(`[${label}] client storage policies on government documents: ${row.document_storage_client_policies}`);
  log(`[${label}] other public tables a client role can reach: ${row.other_tables_reachable_by_clients || "none"}`);
  log(`[${label}] public tables without row level security: ${row.tables_without_rls}`);
  log(`[${label}] owner-rights functions a client role can run: ${row.owner_rights_functions_clients_can_run}`);
  return row;
}

async function documentStructure(client, log) {
  const { rows } = await client.query(`
    select table_name, string_agg(column_name || ' ' || data_type, ', ' order by ordinal_position) as columns
    from information_schema.columns
    where table_schema = 'public' and table_name like 'gov\\_%'
    group by table_name order by table_name`);
  log(`gov_ structure (${rows.length} tables):`);
  for (const row of rows) log(`  ${row.table_name}: ${row.columns}`);
}

export async function applyMigrations(client, migrations, log, { beforeCommit } = {}) {
  const applied = [];
  await client.query("begin");
  try {
    // Two builds racing each other wait here instead of both applying.
    await client.query("select pg_advisory_xact_lock(hashtext($1))", [LOCK_KEY]);
    await client.query(`create schema if not exists supabase_migrations;
      create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text)`);
    const { rows } = await client.query(
      "select version from supabase_migrations.schema_migrations where version = any($1::text[])",
      [migrations.map((migration) => migration.version)]
    );
    const done = new Set(rows.map((row) => row.version));
    for (const migration of migrations) {
      if (done.has(migration.version)) {
        log(`already applied: ${migration.file}`);
        continue;
      }
      const sql = read(join("supabase/migrations", migration.file));
      try {
        await client.query(sql);
      } catch (error) {
        throw new Error(`${migration.file} failed: ${error.message}`);
      }
      await client.query(
        "insert into supabase_migrations.schema_migrations (version, name, statements) values ($1, $2, $3)",
        [migration.version, migration.name, [sql]]
      );
      applied.push(migration.file);
      log(`applied: ${migration.file}`);
    }
    // Anything that must land atomically with the schema (the HMAC secret) runs here, so a
    // failure leaves neither a new schema without its secret nor a half-installed secret.
    if (beforeCommit) await beforeCommit(client);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  }
  return applied;
}

// A suite that tries writes which must be refused (C-044) is also proved from outside its own transaction:
// the runner counts the rows of every table it covers before the suite and after its ROLLBACK, logs both,
// and fails if any count moved. Its NOTICE lines (one per table tried) go to the log as the raw output.
const COUNT_CHECKED_SUITES = new Set(["supabase/tests/c044_approved_requires_approver_regression.sql"]);

export async function coveredTableCounts(client) {
  const { rows } = await client.query(
    "select c.table_name, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', c.table_name), false, true, '')))[1]::text::bigint as n from public.orvanta_approver_rule_coverage() c order by 1"
  );
  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.n)]));
}

export function diffCounts(before, after) {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return names.filter((name) => before[name] !== after[name]).map((name) => `${name}: ${before[name]} -> ${after[name]}`);
}

export async function runSuites(client, suites, log) {
  for (const path of suites) {
    const sql = read(path);
    assertRollbackOnly(path, sql);
    const counted = COUNT_CHECKED_SUITES.has(path);
    const onNotice = (notice) => { if (notice && /^C-044/.test(String(notice.message))) log(`  ${path}: ${notice.message}`); };
    let before = null;
    if (counted) {
      before = await coveredTableCounts(client);
      log(`row counts before ${path}: ${Object.keys(before).length} tables, ${Object.values(before).reduce((a, b) => a + b, 0)} rows`);
      log(`row counts before (raw): ${JSON.stringify(before)}`);
    }
    client.on?.("notice", onNotice);
    try {
      await client.query(stripPsqlMeta(sql));
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw new Error(`${path} failed: ${error.message}`);
    } finally {
      client.removeListener?.("notice", onNotice);
    }
    if (counted) {
      const after = await coveredTableCounts(client);
      log(`row counts after ROLLBACK (raw): ${JSON.stringify(after)}`);
      const moved = diffCounts(before, after);
      if (moved.length) throw new Error(`${path}: row counts changed after ROLLBACK: ${moved.join("; ")}`);
      log(`row counts unchanged after ROLLBACK: ${Object.keys(after).length} tables, ${Object.values(after).reduce((a, b) => a + b, 0)} rows (${path})`);
    }
    log(`passed: ${path}`);
  }
}

/**
 * The gates the weekly Production Verification workflow proves, proved again by
 * every production build of main: the build is the one place that holds the
 * production database credentials, so it need not wait for GitHub secrets.
 * Each suite is one rolled-back transaction. A suite that passes records its
 * evidence; one that fails records nothing and leaves its gate red. None of
 * them fails the build, because they verify the database as it stands, not
 * the code being shipped.
 */
export const RELEASE_VERIFICATION = [
  { key: "rls-regression", suite: "supabase/tests/rls_regression.sql" },
  { key: "execution-transaction-smoke", suite: "supabase/tests/execution_bundle.sql" },
  { key: "accounting-controls-smoke", suite: "supabase/tests/accounting_controls_regression.sql" },
];
const EVIDENCE_HOURS = 336;

async function recordEvidence(client, key, { commit, now, details = {} }) {
  const expires = new Date(now.getTime() + EVIDENCE_HOURS * 60 * 60_000);
  await client.query(
    "insert into public.readiness_evidence (evidence_key, environment, status, commit_sha, details, performed_by, performed_at, expires_at) values ($1, 'production', 'PASS', $2, $3, 'orvanta-release-verifier', $4, $5)",
    [key, commit || null, { verifiedAgainst: "production", source: "production-build", commit: commit || null, ...details }, now.toISOString(), expires.toISOString()]
  );
}

export async function verifyReleaseGates(client, {
  commit,
  log,
  now = new Date(),
  checks = RELEASE_VERIFICATION,
  fileVersions = loadChain().map(({ file }) => versionFromFilename(file)).filter(Boolean),
  readSuite = read,
  repairLedger = (db) => repairLedgerByReplay(db, { files: loadChain(), log }),
}) {
  const results = [];
  for (const { key, suite } of checks) {
    let passed = false;
    try {
      const sql = readSuite(suite);
      assertRollbackOnly(suite, sql);
      await client.query("set statement_timeout = '120s'");
      await client.query(stripPsqlMeta(sql));
      await recordEvidence(client, key, { commit, now });
      passed = true;
      log(`verified: ${key} (${suite}); evidence recorded`);
    } catch (error) {
      await client.query("rollback").catch(() => {});
      log(`not verified: ${key} (${suite}): ${error.message}; no evidence recorded`);
    } finally {
      await client.query("reset statement_timeout").catch(() => {});
    }
    results.push({ key, passed });
  }

  // A migration that reached the database by hand joins the ledger only once
  // a rolled-back replay shows its schema is already there. A rollback that
  // left something behind stops the build: nothing ships on top of a change
  // nobody made on purpose.
  try {
    await repairLedger(client);
  } catch (error) {
    if (error instanceof ReplayLeftChanges) throw error;
    log(`ledger not repaired: ${error.message}`);
  }

  // The chain is read off the database's own ledger, never attested.
  let chainPassed = false;
  try {
    const { rows } = await client.query("select version from supabase_migrations.schema_migrations order by version");
    const diff = diffMigrationChain(fileVersions, rows.map((row) => row.version));
    if (diff.applied) {
      await recordEvidence(client, "migration-chain-applied", { commit, now, details: { fileCount: diff.fileCount, appliedCount: diff.appliedCount } });
      chainPassed = true;
      log(`verified: migration-chain-applied (${diff.fileCount} migrations); evidence recorded`);
    } else {
      log(`not verified: migration-chain-applied: ${diff.missing.length} of ${diff.fileCount} migrations are not in the ledger; no evidence recorded`);
    }
  } catch (error) {
    log(`not verified: migration-chain-applied: ${error.message}; no evidence recorded`);
  }
  results.push({ key: "migration-chain-applied", passed: chainPassed });
  return results;
}

export const OWNER_SECRET_MIN_LENGTH = 32;

/**
 * The two owner secrets, checked on their RAW values before anything touches the database.
 * ORVANTA_OWNER_DECISION_SECRET signs owner decisions and is never derived from, or replaced
 * by, ORVANTA_OWNER_COOKIE_SECRET (which signs the sign-in cookie). Missing, short (<32), or
 * identical secrets fail the release. A local run without them skips the check.
 */
export function assertOwnerSecrets(env, { local = false } = {}) {
  const decision = String(env.ORVANTA_OWNER_DECISION_SECRET ?? "").trim();
  const cookie = String(env.ORVANTA_OWNER_COOKIE_SECRET ?? "").trim();
  if (local && !decision && !cookie) return false;
  if (decision.length < OWNER_SECRET_MIN_LENGTH) {
    throw new Error(`ORVANTA_OWNER_DECISION_SECRET is ${decision ? "shorter than" : "missing; it must be at least"} ${OWNER_SECRET_MIN_LENGTH} characters`);
  }
  if (cookie.length < OWNER_SECRET_MIN_LENGTH) {
    throw new Error(`ORVANTA_OWNER_COOKIE_SECRET is ${cookie ? "shorter than" : "missing; it must be at least"} ${OWNER_SECRET_MIN_LENGTH} characters`);
  }
  if (decision === cookie) throw new Error("ORVANTA_OWNER_DECISION_SECRET must differ from ORVANTA_OWNER_COOKIE_SECRET");
  return true;
}

/**
 * Hares 13/12: ORVANTA_SESSION_HASH_SECRET keys the owner-session ip_hash / ua_hash (v2). It must be present,
 * at least 32 characters, and different from the cookie secret, the decision secret and the owner access key.
 * A local run without it skips the check. Checked on the RAW (trimmed) values; nothing is logged.
 */
export function assertSessionHashSecret(env, { local = false } = {}) {
  const secret = String(env.ORVANTA_SESSION_HASH_SECRET ?? "").trim();
  if (local && !secret) return false;
  if (secret.length < OWNER_SECRET_MIN_LENGTH) {
    throw new Error(`ORVANTA_SESSION_HASH_SECRET is ${secret ? "shorter than" : "missing; it must be at least"} ${OWNER_SECRET_MIN_LENGTH} characters`);
  }
  for (const other of ["ORVANTA_OWNER_COOKIE_SECRET", "ORVANTA_OWNER_DECISION_SECRET", "ORVANTA_OWNER_ACCESS_KEY"]) {
    const value = String(env[other] ?? "").trim();
    if (value && value === secret) throw new Error(`ORVANTA_SESSION_HASH_SECRET must differ from ${other}`);
  }
  return true;
}

/** Installs the raw session-hash secret (never logged) inside the migration transaction. */
async function installSessionHashSecret(client, env, log, { local }) {
  const exists = await client.query("select to_regprocedure('public.orvanta_install_session_hash_secret(text)') as fn");
  if (!exists.rows[0]?.fn) return;
  const raw = String(env.ORVANTA_SESSION_HASH_SECRET ?? "").trim();
  if (!raw) {
    if (local) return;
    throw new Error("ORVANTA_SESSION_HASH_SECRET is missing");
  }
  await client.query("select public.orvanta_install_session_hash_secret($1)", [raw]);
  log("owner-session HMAC secret installed");
}

/** Installs the raw decision secret (never logged) inside the migration transaction. */
async function installOwnerDecisionSecret(client, env, log, { local }) {
  const exists = await client.query("select to_regprocedure('public.orvanta_install_owner_decision_secret(text)') as fn");
  if (!exists.rows[0]?.fn) return;
  const raw = String(env.ORVANTA_OWNER_DECISION_SECRET ?? "").trim();
  if (local && !raw) return;
  if (raw.length < OWNER_SECRET_MIN_LENGTH) throw new Error("ORVANTA_OWNER_DECISION_SECRET is missing or shorter than 32 characters");
  await client.query("select public.orvanta_install_owner_decision_secret($1)", [raw]);
  log("owner-decision HMAC secret installed");
}

async function prepareLocal(client, log) {
  await client.query(read("supabase/tests/local/bootstrap.sql"));
  const redesign = read("supabase/migrations/20260907122056_idea_foundation_redesign.sql");
  const start = redesign.indexOf("create or replace function public.orvanta_update_task_status(");
  const end = redesign.indexOf("end $$;", start);
  if (start < 0 || end < 0) throw new Error("could not find orvanta_update_task_status in 20260907122056");
  await client.query(redesign.slice(start, end + "end $$;".length));
  await client.query(read("supabase/migrations/20260719000100_task_execution_proof_gate.sql"));
  log("local database prepared: bootstrap, the 8-argument confirmation, the real-world guard");
}

async function main() {
  const args = process.argv.slice(2);
  const log = (line) => console.log(`[release-migrations] ${line}`);
  const local = args.includes("--local");
  let candidates;

  if (local) {
    const index = args.indexOf("--url");
    const url = (index >= 0 ? args[index + 1] : process.env.PGURL || "").trim();
    if (!url) throw new Error("--local needs --url <postgres-url> or PGURL");
    assertOwnerSecrets(process.env, { local: true });
    candidates = [{ kind: "local", url }];
  } else if (args.includes("--preflight")) {
    // Runs before the build: a release with a missing or short owner secret stops here.
    const gate = releaseGate(process.env);
    if (!gate.run) {
      log(`preflight skipped: ${gate.reason}`);
      return;
    }
    assertOwnerSecrets(process.env);
    assertSessionHashSecret(process.env);
    log("preflight: owner secrets present, at least 32 characters, and distinct");
    return;
  } else if (args.includes("--release")) {
    const gate = releaseGate(process.env);
    if (!gate.run) {
      log(`skipped: ${gate.reason}`);
      return;
    }
    assertOwnerSecrets(process.env);
    assertSessionHashSecret(process.env);
    candidates = databaseUrls(process.env);
    if (!candidates.length) throw new Error("production build of main without a database URL; refusing to ship code whose schema cannot be applied");
  } else {
    throw new Error("usage: --preflight | --release | --local --url <postgres-url>");
  }

  const { migrations, suites } = loadManifest();
  let client;
  for (const candidate of candidates) {
    const attempt = new pg.Client(connectionConfig(candidate.url, { local }));
    try {
      await attempt.connect();
      client = attempt;
      log(`connected (${candidate.kind})`);
      break;
    } catch (error) {
      // The address never reaches the log; the reason does.
      log(`${candidate.kind} connection failed: ${error.code || error.message}`);
      await attempt.end().catch(() => {});
    }
  }
  if (!client) throw new Error("no configured database connection could be opened");
  try {
    if (local) await prepareLocal(client, log);
    await posture(client, "before", log);
    const applied = await applyMigrations(client, migrations, log, {
      beforeCommit: async (tx) => {
        await installOwnerDecisionSecret(tx, process.env, log, { local });
        await installSessionHashSecret(tx, process.env, log, { local });
      },
    });
    log(applied.length ? `${applied.length} migration(s) applied` : "nothing to apply");
    await runSuites(client, suites, log);
    await posture(client, "after", log);
    await documentStructure(client, log);
    if (!local) await verifyReleaseGates(client, { commit: process.env.VERCEL_GIT_COMMIT_SHA, log });
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(`[release-migrations] FAILED: ${error.message}`);
    process.exit(1);
  });
}
