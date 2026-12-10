-- Deletes the 5 FlatMeta QA accounts (Aku, 10 Dec 2026) and the QA test org one of them owns.
-- Dry run by default: shows what would go, then rolls back. Commit with -v apply=1.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/server/delete-qa-accounts.sql            # dry run
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v apply=1 -f scripts/server/delete-qa-accounts.sql # delete
-- Every foreign key to users is ON DELETE CASCADE or SET NULL, so nothing blocks the delete. Their plots are
-- hidden first (owner becomes NULL on delete). Prints counts and usernames only, never email addresses.
\if :{?apply}
\else
  \set apply 0
\endif
begin;
create temp table qa_users on commit drop as
  select id, username from users
  where lower(email) in (
    'flatmeta-qa-rolw63rv@euploading.com', 'flatmeta-qa-wdacbb5r@euploading.com', 'flatmeta-qa-69qgkgma@euploading.com',
    'flatmeta-qa-5f7zzdm8@euploading.com', 'flatmeta-qa-kx1onk58@euploading.com')
  and role = 'user';
select count(*) as qa_accounts_found, string_agg(username, ', ') as usernames from qa_users;
create temp table qa_orgs on commit drop as
  select o.id, o.name from organizations o
  where o.name = 'FlatMeta QA test org'
    and not exists (select 1 from org_members m where m.org_id = o.id and m.user_id not in (select id from qa_users));
select count(*) as qa_orgs_found from qa_orgs;
update plots set status = 'hidden' where status <> 'hidden' and (owner_user_id in (select id from qa_users) or owner_org_id in (select id from qa_orgs));
delete from sessions where user_id in (select id from qa_users);
delete from organizations where id in (select id from qa_orgs);
delete from users where id in (select id from qa_users);
\if :apply
  commit;
  \echo 'Deleted.'
\else
  rollback;
  \echo 'Dry run: nothing changed. Re-run with -v apply=1 to delete.'
\endif
