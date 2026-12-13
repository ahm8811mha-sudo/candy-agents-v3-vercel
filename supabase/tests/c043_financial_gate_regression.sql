\set ON_ERROR_STOP on

-- Rollback-only. C-038/C-043 hardening (migration 20261206000700):
-- payload v2 (text and amount are signed; fixed vector shared with the Node test),
-- the owner allow-list, the APPROVED-needs-an-owner-decision rule on financial_transactions,
-- and the marking of the six analysis rows (no deletion, original status kept, duplicate noted).

begin;
set search_path = public, extensions, pg_temp;

create function pg_temp.expect_error(p_sql text, p_expected text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_expected or sqlerrm like '%' || p_expected || '%' then return; end if;
    raise exception 'expected % from [%], got: %', p_expected, left(p_sql, 140), sqlerrm;
  end;
  raise exception 'expected % from [%], but it succeeded', p_expected, left(p_sql, 140);
end
$$;

select public.orvanta_install_owner_decision_secret('c038-test-owner-decision-hmac-secret-ok');

create function pg_temp.record_owner(p_id text, p_tenant text, p_by text, p_text text, p_effects jsonb, p_override_text text default null) returns void
language plpgsql set search_path = public, extensions as $h$
declare
  v_secret text; v_at text := '2026-12-06T07:41:00.000Z'; v_hash text := repeat('ef', 32); v_payload text; v_att text;
begin
  select sec.secret into v_secret from orvanta_private.owner_decision_secret sec where sec.k = 'hmac';
  -- The signature is made over p_override_text when given (a tampered request signs one thing and sends another).
  v_payload := public.orvanta_owner_decision_payload(p_id, p_tenant, p_by, date '2026-12-06', 'OWNER_DEVICE', v_hash, 'regression/1.0', '203.0.113.10', v_at,
    coalesce(p_override_text, p_text), public.orvanta_owner_decision_amount(p_effects));
  v_att := encode(hmac(v_payload::bytea, v_secret::bytea, 'sha256'), 'hex');
  perform public.orvanta_record_owner_decision(p_id, p_tenant, p_by, p_text, date '2026-12-06', 'test', null, p_effects, 'OWNER_DEVICE', v_hash, 'regression/1.0', '203.0.113.10', v_at, v_att);
end
$h$;

-- The fixed vector: the same inputs and secret as lib/company/ownerDecisionAuth.test.ts give the same HMAC in Node and in SQL.
do $$
declare
  v_payload text := public.orvanta_owner_decision_payload('od-vector', 'orvanta-vector', 'أحمد ناصر الأحمد', date '2026-12-06', 'OWNER_DEVICE', repeat('ab', 32),
    'Mozilla/5.0 Vector', '203.0.113.7', '2026-12-06T07:41:00.000Z', 'اعتمدت ميزانية 5000', public.orvanta_owner_decision_amount('{"amountSAR": 5000}'::jsonb));
  v_hmac text := encode(hmac(v_payload::bytea, 'c038-test-owner-decision-hmac-secret-ok'::bytea, 'sha256'), 'hex');
begin
  if v_hmac <> 'b92e2eee2b660cfb1570e01c6da3c286e72eb1b1c3d31dcdb0311a7b9700c2b3' then
    raise exception 'payload v2 differs between SQL and Node: %', v_hmac;
  end if;
  if public.orvanta_owner_decision_amount('{"amountSAR": "1500.50"}'::jsonb) <> '1500.5'
     or public.orvanta_owner_decision_amount('{"amountSAR": " 5000"}'::jsonb) <> ''
     or public.orvanta_owner_decision_amount('{"amountSAR": -5}'::jsonb) <> ''
     or public.orvanta_owner_decision_amount('{}'::jsonb) <> '' then
    raise exception 'canonical amount text differs from the Node implementation';
  end if;
end
$$;

-- The allow-list: Ahmad only; any other non-empty name is refused, whatever its signature.
do $$
begin
  if not public.orvanta_owner_identity_allowed('أحمد ناصر الأحمد') or not public.orvanta_owner_identity_allowed('  أحمد ناصر الأحمد ') then
    raise exception 'allow-list lost the owner';
  end if;
  if public.orvanta_owner_identity_allowed('session') or public.orvanta_owner_identity_allowed('') or public.orvanta_owner_identity_allowed(null) then
    raise exception 'allow-list accepts a name that is not an owner';
  end if;
  perform pg_temp.expect_error(
    $q$select pg_temp.record_owner('od-notowner', 'orvanta-c043', 'session', 'x', '{}'::jsonb)$q$,
    'OWNER_DECISION_NOT_ALLOWED');
  -- Changing the decision text or the amount after signing breaks the attestation.
  perform pg_temp.expect_error(
    $q$select pg_temp.record_owner('od-text-tamper', 'orvanta-c043', 'أحمد ناصر الأحمد', 'اعتمدت 9000', '{"amountSAR": 5000}'::jsonb, 'اعتمدت 5000')$q$,
    'OWNER_DECISION_ATTESTATION_INVALID');
  perform pg_temp.expect_error(
    $q$select public.orvanta_record_owner_decision('od-amt-tamper', 'orvanta-c043', 'أحمد ناصر الأحمد', 'x', date '2026-12-06', 't', null, '{"amountSAR": 9000}'::jsonb,
         'OWNER_DEVICE', repeat('ef', 32), 'regression/1.0', '203.0.113.10', '2026-12-06T07:41:00.000Z',
         encode(hmac(public.orvanta_owner_decision_payload('od-amt-tamper', 'orvanta-c043', 'أحمد ناصر الأحمد', date '2026-12-06', 'OWNER_DEVICE', repeat('ef', 32), 'regression/1.0', '203.0.113.10', '2026-12-06T07:41:00.000Z', 'x', '5000')::bytea,
           (select secret from orvanta_private.owner_decision_secret where k = 'hmac')::bytea, 'sha256'), 'hex'))$q$,
    'OWNER_DECISION_ATTESTATION_INVALID');
end
$$;

-- A secret shorter than 32 characters is refused at install.
do $$
begin
  perform pg_temp.expect_error($q$select public.orvanta_install_owner_decision_secret('too-short')$q$, 'OWNER_DECISION_SECRET_TOO_SHORT');
end
$$;

-- financial_transactions: APPROVED needs an approver and a verified owner decision that covers the amount.
do $$
declare
  v_tenant text := 'orvanta-c043';
  v_owner text := 'أحمد ناصر الأحمد';
begin
  insert into public.financial_transactions (id, opportunity_id, type, amount, description, status, tenant_id)
  values ('fin-pending', null, 'BUDGET', 5000, 'pending request', 'PENDING', v_tenant);
  -- Default status is PENDING.
  insert into public.financial_transactions (id, opportunity_id, type, amount, description, tenant_id)
  values ('fin-default', null, 'BUDGET', 100, 'default status', v_tenant);
  if (select status from public.financial_transactions where id = 'fin-default') <> 'PENDING' then
    raise exception 'default status is not PENDING';
  end if;

  perform pg_temp.expect_error(
    $q$insert into public.financial_transactions (id, opportunity_id, type, amount, description, status, tenant_id)
       values ('fin-bad-1', null, 'BUDGET', 5000, 'x', 'APPROVED', 'orvanta-c043')$q$,
    'APPROVAL_APPROVER_REQUIRED');
  perform pg_temp.expect_error(
    $q$insert into public.financial_transactions (id, opportunity_id, type, amount, description, status, tenant_id, approved_by)
       values ('fin-bad-2', null, 'BUDGET', 5000, 'x', 'APPROVED', 'orvanta-c043', 'أحمد ناصر الأحمد')$q$,
    'FINANCIAL_APPROVAL_REQUIRED');
  perform pg_temp.expect_error(
    $q$insert into public.financial_transactions (id, opportunity_id, type, amount, description, status, tenant_id, approved_by, owner_decision_id)
       values ('fin-bad-3', null, 'BUDGET', 5000, 'x', 'APPROVED', 'orvanta-c043', 'أحمد ناصر الأحمد', 'od-does-not-exist')$q$,
    'FINANCIAL_APPROVAL_DECISION_INVALID');
  perform pg_temp.expect_error(
    $q$update public.financial_transactions set status = 'APPROVED' where id = 'fin-pending'$q$,
    'APPROVAL_APPROVER_REQUIRED');
  perform pg_temp.expect_error(
    $q$update public.financial_transactions set status = 'APPROVED', approved_by = 'أحمد ناصر الأحمد' where id = 'fin-pending'$q$,
    'FINANCIAL_APPROVAL_REQUIRED');

  perform pg_temp.record_owner('od-fin-5000', v_tenant, v_owner, 'أعتمد 5000', '{"amountSAR": 5000}'::jsonb);
  perform pg_temp.record_owner('od-fin-noamount', v_tenant, v_owner, 'أعتمد', '{}'::jsonb);

  perform pg_temp.expect_error(
    $q$insert into public.financial_transactions (id, opportunity_id, type, amount, description, status, tenant_id, approved_by, owner_decision_id)
       values ('fin-bad-4', null, 'BUDGET', 5001, 'x', 'APPROVED', 'orvanta-c043', 'أحمد ناصر الأحمد', 'od-fin-5000')$q$,
    'FINANCIAL_APPROVAL_AMOUNT');
  perform pg_temp.expect_error(
    $q$insert into public.financial_transactions (id, opportunity_id, type, amount, description, status, tenant_id, approved_by, owner_decision_id)
       values ('fin-bad-5', null, 'BUDGET', 10, 'x', 'APPROVED', 'orvanta-c043', 'أحمد ناصر الأحمد', 'od-fin-noamount')$q$,
    'FINANCIAL_APPROVAL_AMOUNT');
  perform pg_temp.expect_error(
    $q$insert into public.financial_transactions (id, opportunity_id, type, amount, description, status, tenant_id, approved_by, owner_decision_id)
       values ('fin-bad-6', null, 'BUDGET', 100, 'x', 'APPROVED', 'orvanta-c043', 'someone else', 'od-fin-5000')$q$,
    'FINANCIAL_APPROVAL_DECISION_INVALID');
  perform pg_temp.expect_error(
    $q$insert into public.financial_transactions (id, opportunity_id, type, amount, description, status, tenant_id, approved_by, owner_decision_id)
       values ('fin-bad-7', null, 'BUDGET', 100, 'x', 'APPROVED', 'other-tenant', 'أحمد ناصر الأحمد', 'od-fin-5000')$q$,
    'FINANCIAL_APPROVAL_DECISION_INVALID');
  perform pg_temp.expect_error(
    $q$insert into public.financial_transactions (id, opportunity_id, type, amount, description, status, tenant_id, approved_by, owner_decision_id, duplicate_of)
       values ('fin-bad-8', null, 'BUDGET', 100, 'x', 'APPROVED', 'orvanta-c043', 'أحمد ناصر الأحمد', 'od-fin-5000', 'fin-pending')$q$,
    'FINANCIAL_APPROVAL_DUPLICATE');

  -- A legacy-labelled decision cannot even be inserted, so it can never back money.
  perform set_config('orvanta.owner_attestation_ok', '1', true);
  perform pg_temp.expect_error(
    $q$insert into public.company_owner_decisions (id, tenant_id, decided_by, decision_text, decided_on, source, effects, auth_method, auth_legacy)
       values ('od-fin-legacy', 'orvanta-c043', 'أحمد ناصر الأحمد', 'قديم', date '2026-12-05', 't', '{"amountSAR": 9999}'::jsonb, 'LEGACY', true)$q$,
    'OWNER_DECISION_LEGACY_NOT_INSERTABLE');
  perform set_config('orvanta.owner_attestation_ok', '', true);
end
$$;

do $$
begin
  insert into public.financial_transactions (id, opportunity_id, type, amount, description, status, tenant_id, approved_by, owner_decision_id)
  values ('fin-ok', null, 'BUDGET', 5000, 'covered', 'APPROVED', 'orvanta-c043', 'أحمد ناصر الأحمد', 'od-fin-5000');
  -- Once approved, a row that keeps its amount can be edited (a note) without a second decision;
  -- raising the amount needs the decision to cover it.
  update public.financial_transactions set description = 'covered, edited' where id = 'fin-ok';
  perform pg_temp.expect_error($q$update public.financial_transactions set amount = 6000 where id = 'fin-ok'$q$, 'FINANCIAL_APPROVAL_AMOUNT');
end
$$;

-- Six analysis rows (ids prefixed c043t- so the run cannot meet real rows): approved with no approver, as the old
-- route wrote them, then marked. Everything here is rolled back.
do $$
declare
  v_marked integer;
  r record;
  v_dup text;
begin
  alter table public.financial_transactions disable trigger orvanta_guard_financial_transaction_approval;
  alter table public.financial_transactions disable trigger "00_orvanta_require_recorded_approver"; -- C-044 (later migration); seeding legacy rows only
  insert into public.financial_transactions (id, opportunity_id, type, amount, description, status, tenant_id, created_at) values
    ('c043t-1', null, 'BUDGET', 30000, 'ميزانية التحليل والاختبار', 'APPROVED', 'golden-star', '2026-06-24 10:00+00'),
    ('c043t-2', null, 'BUDGET', 50000, 'ميزانية التحليل والاختبار', 'APPROVED', 'golden-star', '2026-06-25 10:00+00'),
    ('c043t-3', null, 'BUDGET', 5000, 'ميزانية التحليل والاختبار', 'APPROVED', 'golden-star', '2026-06-26 10:00+00'),
    ('c043t-4', null, 'BUDGET', 5000, 'ميزانية التحليل والاختبار', 'APPROVED', 'golden-star', '2026-07-16 10:00+00'),
    ('c043t-5', null, 'BUDGET', 1500, 'ميزانية التحليل والاختبار', 'APPROVED', 'golden-star', '2026-07-16 14:00:00+00'),
    ('c043t-6', null, 'BUDGET', 1500, 'ميزانية التحليل والاختبار', 'APPROVED', 'golden-star', '2026-07-16 14:00:27+00'),
    ('c043u-unrelated', null, 'BUDGET', 700, 'untouched', 'APPROVED', 'golden-star', '2026-06-01 10:00+00');
  alter table public.financial_transactions enable trigger orvanta_guard_financial_transaction_approval;
  alter table public.financial_transactions enable trigger "00_orvanta_require_recorded_approver";

  v_marked := public.orvanta_mark_financial_rows_analysis_only(
    array['c043t-1', 'c043t-2', 'c043t-3', 'c043t-4', 'c043t-5', 'c043t-6'],
    'غير معتمدة — قيمة تحليل',
    'قرار سلطان 6/12 11:27، تأكيد عبدالرحمن 11:28',
    jsonb_build_object('c043t-6', 'c043t-5'));
  if v_marked <> 6 then raise exception 'expected 6 rows marked, got %', v_marked; end if;
  -- Idempotent: nothing left to mark.
  if public.orvanta_mark_financial_rows_analysis_only(array['c043t-1'], 'n', 'r') <> 0 then
    raise exception 'marking is not idempotent';
  end if;

  if (select count(*) from public.financial_transactions where id like 'c043t-%') <> 6 then raise exception 'a row was deleted'; end if;
  for r in select * from public.financial_transactions where id like 'c043t-%' loop
    if r.status <> 'ANALYSIS_ONLY' then raise exception 'row % status %', r.id, r.status; end if;
    if r.description not like '%غير معتمدة — قيمة تحليل%' or r.description not like '%قرار سلطان 6/12 11:27، تأكيد عبدالرحمن 11:28%' then
      raise exception 'row % missing the note or reference: %', r.id, r.description;
    end if;
    if r.metadata -> 'correctedFrom' ->> 'status' <> 'APPROVED' or (r.metadata -> 'correctedFrom' ->> 'amount')::numeric <> r.amount then
      raise exception 'row % did not keep its original status and amount', r.id;
    end if;
    if not exists (select 1 from public.audit_log a where a.entity_id = r.id and a.action = 'FINANCIAL_ROW_MARKED_ANALYSIS_ONLY') then
      raise exception 'row % has no audit entry', r.id;
    end if;
  end loop;
  select duplicate_of into v_dup from public.financial_transactions where id = 'c043t-6';
  if v_dup is distinct from 'c043t-5' then raise exception 'row six is not marked a duplicate of row five: %', v_dup; end if;
  if (select duplicate_of from public.financial_transactions where id = 'c043t-5') is not null then raise exception 'row five wrongly marked'; end if;
  if (select status from public.financial_transactions where id = 'c043u-unrelated') <> 'APPROVED' then raise exception 'an unrelated old row was touched'; end if;

  -- A marked row cannot be flipped back to APPROVED without an owner decision.
  perform pg_temp.expect_error($q$update public.financial_transactions set status = 'APPROVED' where id = 'c043t-1'$q$, 'APPROVAL_APPROVER_REQUIRED');
  perform pg_temp.expect_error($q$update public.financial_transactions set status = 'APPROVED', approved_by = 'أحمد ناصر الأحمد' where id = 'c043t-1'$q$, 'FINANCIAL_APPROVAL_REQUIRED');
  -- And no approved row without an approver exists except the one untouched old row.
  if (select count(*) from public.financial_transactions where id like 'c043_-%' and status = 'APPROVED' and coalesce(approved_by, '') = '') <> 1 then
    raise exception 'unexpected APPROVED rows without an approver';
  end if;
end
$$;

-- A client role cannot approve a financial row by any route; the service role is bound by the same trigger.
do $$
begin
  perform set_config('role', 'service_role', true);
  -- Refused either by the trigger or, where the key has no insert right at all, by permission.
  begin
    insert into public.financial_transactions (id, opportunity_id, type, amount, description, status, tenant_id)
    values ('fin-svc', null, 'BUDGET', 1, 'x', 'APPROVED', 'golden-star');
    raise exception 'the service role approved a financial row without an owner decision';
  exception when others then
    if sqlerrm like 'the service role approved%' then raise; end if;
    if sqlerrm not like '%FINANCIAL_APPROVAL_REQUIRED%' and sqlerrm not like '%APPROVAL_APPROVER_REQUIRED%' and sqlerrm not like '%permission denied%' then raise; end if;
  end;
  perform pg_temp.expect_error($q$select public.orvanta_mark_financial_rows_analysis_only(array['x'], 'n', 'r')$q$, 'permission denied');
  perform set_config('role', 'postgres', true);
end
$$;

rollback;
