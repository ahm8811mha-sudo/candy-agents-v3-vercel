-- C-038: a cancelled project closes its CEO-office follow-up items (متابعة تنفيذ)
-- without deleting them. Existing items for cancelled projects are closed now;
-- a trigger does the same from here on.

create or replace function public.orvanta_cancel_ceo_office_for_project()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_note text;
begin
  if new.status is distinct from 'CANCELLED' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'CANCELLED' then
    return new;
  end if;
  v_note := coalesce(nullif(btrim(coalesce(new.cancel_note, '')), ''), 'ملغى بأمر المالك — بداية جديدة');
  update public.ceo_office_items i
  set status = 'CANCELLED',
      notes = case
        when coalesce(i.notes, '') = '' then v_note
        when i.notes like '%' || v_note || '%' then i.notes
        else i.notes || E'\n' || v_note
      end,
      metadata = coalesce(i.metadata, '{}'::jsonb) || jsonb_build_object(
        'cancelled', jsonb_build_object(
          'by', 'owner',
          'at', now(),
          'note', v_note,
          'projectId', new.id::text,
          'decisionId', coalesce(new.cancel_decision_id, '')
        )
      ),
      updated_at = now()
  where coalesce(i.tenant_id, '') in (new.tenant_id::text, '')
    and coalesce(i.status, '') not in ('CANCELLED', 'DONE', 'ARCHIVED')
    and (
      i.metadata ->> 'project_id' = new.id::text
      or i.metadata ->> 'projectId' = new.id::text
    );
  return new;
end
$$;

drop trigger if exists orvanta_cancel_ceo_office_for_project on public.projects;
create trigger orvanta_cancel_ceo_office_for_project
  after insert or update of status on public.projects
  for each row execute function public.orvanta_cancel_ceo_office_for_project();

-- Existing follow-ups for projects already cancelled. Nothing is deleted.
-- Touching status retriggers the function above (cancelled -> cancelled is a no-op
-- on the project; we apply the same update explicitly so today's rows close).
update public.ceo_office_items i
set status = 'CANCELLED',
    notes = case
      when coalesce(i.notes, '') = '' then coalesce(p.cancel_note, 'ملغى بأمر المالك — بداية جديدة')
      when i.notes like '%' || coalesce(p.cancel_note, 'ملغى بأمر المالك — بداية جديدة') || '%' then i.notes
      else i.notes || E'\n' || coalesce(p.cancel_note, 'ملغى بأمر المالك — بداية جديدة')
    end,
    metadata = coalesce(i.metadata, '{}'::jsonb) || jsonb_build_object(
      'cancelled', jsonb_build_object(
        'by', 'owner',
        'at', now(),
        'note', coalesce(p.cancel_note, 'ملغى بأمر المالك — بداية جديدة'),
        'projectId', p.id::text,
        'decisionId', coalesce(p.cancel_decision_id, '')
      )
    ),
    updated_at = now()
from public.projects p
where p.status = 'CANCELLED'
  and coalesce(i.status, '') not in ('CANCELLED', 'DONE', 'ARCHIVED')
  and (
    i.metadata ->> 'project_id' = p.id::text
    or i.metadata ->> 'projectId' = p.id::text
  );

revoke all on function public.orvanta_cancel_ceo_office_for_project() from public, anon, authenticated;
