-- Hares, 13/12/2026: three legacy company_approvals rows are APPROVED and archived by the owner's 6/12 order
-- (5,000 SAR apr-execution-35ccc6df-e1bf-439c-b0a6-8b249a5bed46, 3,000 SAR apr-execution-d42e143d-..., 3,000 SAR
-- apr-execution-1f7d19b2-...). The approval was not issued by the owner (C-038). They are set to CANCELLED.
-- Nothing is deleted: the original status stays in metadata.correctedFrom, the archive mark stays, the note is
-- added, and each row gets an audit_log entry. Only these three ids are touched, and only while they are APPROVED.

do $$
declare
  r record;
  v_note text := 'مغلق بأمر المالك 6/12/2026 — شركة جديدة؛ اعتماد غير صادر من المالك (C-038)';
  v_now timestamptz := now();
begin
  if to_regclass('public.company_approvals') is null then
    return;
  end if;
  for r in
    select a.id, a.tenant_id, a.status, a.amount, a.decided_by
    from public.company_approvals a
    where a.id in ('apr-execution-35ccc6df-e1bf-439c-b0a6-8b249a5bed46',
                   'apr-execution-d42e143d-4e9f-464d-ac65-dd448f9d9a1a',
                   'apr-execution-1f7d19b2-a9f5-41fe-b010-63e3930fa2a7')
      and a.status = 'APPROVED'
    for update
  loop
    update public.company_approvals
    set status = 'CANCELLED',
        metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
          'correctedFrom', coalesce(metadata -> 'correctedFrom', jsonb_build_object('status', r.status, 'amount', r.amount, 'decidedBy', r.decided_by, 'at', v_now)),
          'ownerClose', jsonb_build_object('orderRef', 'order-2026-12-06-close-all', 'note', v_note, 'at', v_now, 'by', 'owner (decision relayed by Hares 13/12/2026)', 'from', r.status, 'to', 'CANCELLED'),
          'note', v_note)
    where id = r.id;

    insert into public.audit_log (id, tenant_id, actor, role, action, entity_type, entity_id, detail, created_at, metadata)
    values (
      'aud-close0612-company_approvals-legacy-approved-' || r.id, r.tenant_id,
      'owner (decision relayed by Hares 13/12/2026; executed by it)', 'OWNER', 'OWNER_CLOSE_ALL_2026_12_06',
      'company_approvals', r.id,
      v_note || ': company_approvals.status ' || r.status || ' → CANCELLED؛ المبلغ ' || coalesce(r.amount::text, '?') || ' ر.س. لا شيء حُذف.',
      v_now,
      jsonb_build_object('orderRef', 'order-2026-12-06-close-all', 'note', v_note,
                         'correctedFrom', jsonb_build_object('status', r.status, 'amount', r.amount, 'decidedBy', r.decided_by))
    ) on conflict (id) do nothing;
  end loop;
end
$$;
