-- Sign-up source (1 Dec 2026). Expand-only: three nullable columns on users, written once when the account is created.
-- signup_from = the page the person signed up on; landing_path = the first page of that visit; landing_source = the
-- ?from= tag, utm_source or the outside site that sent them. Paths only, never a query string.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "signup_from" text;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "landing_path" text;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "landing_source" text;
