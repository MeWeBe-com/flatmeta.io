-- 3 Dec 2026 email audit: one-time links for "forgot password" and "change email". Only the SHA-256 of the token is
-- stored; each link expires after an hour and works once. Expand-only: one new table.
CREATE TABLE IF NOT EXISTS "account_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "purpose" text NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "new_email" citext,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "account_tokens_user_idx" ON "account_tokens" ("user_id", "purpose", "created_at");
