begin;
do $$
declare
  key text := 'mail-test-' || gen_random_uuid();
  n integer;
begin
  if has_table_privilege('anon','public.correspondence_messages','SELECT,UPDATE,INSERT,DELETE') or
     has_table_privilege('authenticated','public.correspondence_messages','SELECT,UPDATE,INSERT,DELETE') then
    raise exception 'Unexpected mail access';
  end if;
  insert into public.correspondence_messages(id,tenant_id,reference,direction,mailbox,from_email,to_email,subject,status,needs_approval)
  values(key,'test',key,'OUTBOUND','DRAFTS','sender@example.invalid','recipient@example.invalid','test','PENDING_APPROVAL',true);
  update public.correspondence_messages set revision=1 where tenant_id='test' and id=key and revision=0;
  get diagnostics n = row_count;
  if n<>1 then raise exception 'Mail revision not saved'; end if;
  update public.correspondence_messages set revision=1 where tenant_id='test' and id=key and revision=0;
  get diagnostics n = row_count;
  if n<>0 then raise exception 'Duplicate mail claim'; end if;
end $$;
rollback;
