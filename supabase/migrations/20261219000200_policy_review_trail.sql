-- Preserve existing signatories as recorded. Never infer extra reviews for old approvals.
alter table public.company_policies add column if not exists review_trail jsonb not null default '[]'::jsonb;
