-- 3 Dec 2026 owner cost-control rule: AI design credits the customer PAID for (Design Packs) are kept apart from free
-- ones (achievements, admin gifts), because only paid credits may use the paid AI API. Expand-only: one column.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ai_credits_paid" integer NOT NULL DEFAULT 0;
