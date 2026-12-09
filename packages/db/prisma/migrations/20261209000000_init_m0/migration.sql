-- M0 Initial Bootstrap Migration
-- Creates minimal system_metadata table for deployment / demo-seed tracking (GUARD-03).

CREATE TABLE IF NOT EXISTS "system_metadata" (
    "key" TEXT NOT NULL,
    "value_json" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "system_metadata_pkey" PRIMARY KEY ("key")
);

