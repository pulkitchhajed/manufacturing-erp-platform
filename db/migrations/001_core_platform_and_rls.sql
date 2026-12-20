-- =============================================================================
-- 001_core_platform_and_rls.sql
-- Manufacturing ERP Platform (PRD v4.0 / Architecture v1.3)
-- Core hierarchy, dual-level RLS helpers, Super Admin isolated control plane,
-- email+password self-service auth, universal UoM & dual-UoM master.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Non-superuser runtime role (MUST NOT have BYPASSRLS).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user NOLOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

-- Fail-closed session-context helpers (ALWAYS set via SET LOCAL inside txns for PgBouncer safety!)
CREATE OR REPLACE FUNCTION app_current_tenant_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_current_active_company_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.active_company_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_allowed_company_ids() RETURNS uuid[]
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    string_to_array(NULLIF(current_setting('app.allowed_company_ids', true), ''), ',')::uuid[],
    ARRAY[]::uuid[]
  );
$$;

-- =============================================================================
-- ISOLATED SUPER ADMIN CONTROL PLANE (Separate identity pool, zero tenant sidebar)
-- =============================================================================
CREATE TABLE platform_admins (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email           text NOT NULL UNIQUE CHECK (email = lower(email)),
  full_name       text NOT NULL,
  password_hash   text NOT NULL, -- Argon2id
  mfa_enabled     boolean NOT NULL DEFAULT false,
  mfa_secret_enc  text,
  ip_allowlist    inet[] NOT NULL DEFAULT ARRAY[]::inet[],
  is_active       boolean NOT NULL DEFAULT true,
  last_login_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE saas_plan_versions (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_code              text NOT NULL,
  version                integer NOT NULL CHECK (version > 0),
  display_name           text NOT NULL,
  billing_interval       text NOT NULL CHECK (billing_interval IN ('MONTHLY', 'ANNUAL', 'FREE_LAUNCH')),
  base_fee_inr           numeric(18,4) NOT NULL DEFAULT 0 CHECK (base_fee_inr >= 0),
  annual_discount_pct    numeric(6,3) NOT NULL DEFAULT 0 CHECK (annual_discount_pct BETWEEN 0 AND 100),
  -- NULL = unlimited (used during Free Launch per PRD v4.0 Q7/Q8)
  seat_limit             integer,
  storage_gb_limit       numeric(12,3),
  monthly_doc_limit      integer,
  monthly_gsp_limit      integer,
  monthly_pdf_limit      integer,
  overage_rules_json     jsonb NOT NULL DEFAULT '{}'::jsonb,
  entitlements_json      jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_public              boolean NOT NULL DEFAULT false,
  created_by_admin_id    uuid REFERENCES platform_admins(id),
  created_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_code, version)
);

-- =============================================================================
-- 3-TIER HIERARCHY: TENANT -> COMPANY (LEGAL ENTITY) -> PLANT -> WAREHOUSE -> LOCATION
-- =============================================================================
CREATE TABLE tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  status      text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'GRACE', 'SUSPENDED', 'PENDING_DELETE', 'DELETED')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE companies (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                uuid NOT NULL REFERENCES tenants(id),
  company_code             text NOT NULL UNIQUE CHECK (company_code ~ '^[A-Z0-9]{3,20}$'),
  legal_name               text NOT NULL,
  display_name             text NOT NULL,
  what_we_make             text,
  gstin                    text CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$'),
  state_code               text,
  fy_start_month           smallint NOT NULL DEFAULT 4 CHECK (fy_start_month BETWEEN 1 AND 12),
  address_json             jsonb NOT NULL DEFAULT '{}'::jsonb,
  bank_details_json        jsonb NOT NULL DEFAULT '{}'::jsonb,
  logo_png_s3_key          text, -- Rasterized 300-DPI PNG (even if uploaded as SVG)
  letterhead_s3_key        text,
  signature_s3_key         text,
  stamp_s3_key             text,
  -- Tenant-owner configurable business policies (PRD v4.0 Q24/Q25/Q28/Q30/Q43)
  policies_json            jsonb NOT NULL DEFAULT jsonb_build_object(
    'negative_stock_policy', 'BLOCK',
    'enable_dual_uom', false,
    'freight_allocation_basis', 'VALUE',
    'freight_allocate_over', 'RECEIVED_QTY',
    'tds_timing_policy', 'CREDIT_OR_PAYMENT_EARLIER',
    'scrap_valuation_mode', 'NRV_REDUCE_WIP',
    'qr_mandatory_always', true,
    'allow_supervisor_qr_override', true
  ),
  status                   text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'PENDING_DELETE', 'ARCHIVED')),
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_companies_tenant ON companies(tenant_id);

-- Per-company SaaS subscriptions & metering (Q6: billed per company; unlimited at free launch)
CREATE TABLE company_subscriptions (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                uuid NOT NULL REFERENCES tenants(id),
  company_id               uuid NOT NULL UNIQUE REFERENCES companies(id),
  plan_version_id          uuid NOT NULL REFERENCES saas_plan_versions(id),
  custom_discount_pct      numeric(6,3) NOT NULL DEFAULT 0 CHECK (custom_discount_pct BETWEEN 0 AND 100),
  contract_snapshot_json   jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at               timestamptz NOT NULL DEFAULT now(),
  ends_at                  timestamptz
);

CREATE TABLE company_usage_meters (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL REFERENCES tenants(id),
  company_id          uuid NOT NULL REFERENCES companies(id),
  period_ym           char(7) NOT NULL CHECK (period_ym ~ '^[0-9]{4}-[0-9]{2}$'),
  active_users_count  integer NOT NULL DEFAULT 0,
  disabled_users_cnt  integer NOT NULL DEFAULT 0,
  documents_count     integer NOT NULL DEFAULT 0,
  gsp_api_calls       integer NOT NULL DEFAULT 0,
  pdf_renders_count   integer NOT NULL DEFAULT 0,
  storage_bytes       bigint  NOT NULL DEFAULT 0,
  est_infra_cost_inr  numeric(18,4) NOT NULL DEFAULT 0,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, period_ym)
);

CREATE TABLE plants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  company_id  uuid NOT NULL REFERENCES companies(id),
  code        text NOT NULL,
  name        text NOT NULL,
  address_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active   boolean NOT NULL DEFAULT true,
  UNIQUE (company_id, code)
);

CREATE TABLE warehouses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  company_id  uuid NOT NULL REFERENCES companies(id),
  plant_id    uuid NOT NULL REFERENCES plants(id),
  code        text NOT NULL,
  name        text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('PHYSICAL', 'VIRTUAL_SYSTEM', 'JOB_WORK_VENDOR')),
  vendor_party_id uuid,
  is_active   boolean NOT NULL DEFAULT true,
  UNIQUE (company_id, code)
);

CREATE TABLE locations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  company_id   uuid NOT NULL REFERENCES companies(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  code         text NOT NULL,
  name         text NOT NULL,
  stage_bucket text NOT NULL CHECK (stage_bucket IN (
    'IN_TRANSIT_IN', 'QC_HOLD', 'RAW_STORE', 'WIP', 'JOB_WORK', 'FG_STORE', 'REJECTED', 'SCRAP', 'DISPATCH_TRANSIT'
  )),
  bin_qr_code  text UNIQUE,
  is_active    boolean NOT NULL DEFAULT true,
  UNIQUE (warehouse_id, code)
);

-- =============================================================================
-- IDENTITY, EMAIL+PASSWORD SELF-SERVICE AUTH & IMMUTABLE TENANT OWNER
-- =============================================================================
CREATE TABLE tenant_users (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  primary_company_id    uuid REFERENCES companies(id),
  scope_type            text NOT NULL CHECK (scope_type IN ('TENANT_OWNER', 'COMPANY_USER', 'EXTERNAL_CA')),
  email                 text NOT NULL CHECK (email = lower(email)),
  full_name             text NOT NULL,
  password_hash         text NOT NULL, -- Argon2id
  email_verified_at     timestamptz,
  -- Optional MFA hooks reserved for future (disabled for tenant users in 1.0 per Q15)
  mfa_enabled           boolean NOT NULL DEFAULT false,
  mfa_secret_enc        text,
  failed_login_count    smallint NOT NULL DEFAULT 0,
  locked_until          timestamptz,
  status                text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED', 'REMOVED')),
  created_by_user_id    uuid REFERENCES tenant_users(id),
  created_by_admin_id   uuid REFERENCES platform_admins(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
-- Once a display name or email is taken inside a company, no duplicate in that company (Q12)
CREATE UNIQUE INDEX uq_user_email_per_company
  ON tenant_users (COALESCE(primary_company_id, '00000000-0000-0000-0000-000000000000'::uuid), email)
  WHERE status <> 'REMOVED';
CREATE UNIQUE INDEX uq_user_name_per_company
  ON tenant_users (COALESCE(primary_company_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(full_name))
  WHERE status <> 'REMOVED';

-- Enforce immutable Tenant Owner invariant (Q20: rights can never be removed or deleted without transfer)
CREATE OR REPLACE FUNCTION prevent_tenant_owner_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.scope_type = 'TENANT_OWNER' AND (TG_OP = 'DELETE' OR NEW.status <> 'ACTIVE' OR NEW.scope_type <> 'TENANT_OWNER') THEN
    RAISE EXCEPTION 'TENANT_OWNER_IMMUTABLE: Transfer ownership before disabling, demoting, or deleting the Tenant Owner';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER trg_protect_tenant_owner
  BEFORE UPDATE OR DELETE ON tenant_users
  FOR EACH ROW EXECUTE FUNCTION prevent_tenant_owner_delete();

CREATE TABLE user_company_memberships (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  user_id         uuid NOT NULL REFERENCES tenant_users(id),
  company_id      uuid NOT NULL REFERENCES companies(id),
  role_name       text NOT NULL,
  plant_ids       uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  warehouse_ids   uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  actions_json    jsonb NOT NULL DEFAULT '{}'::jsonb, -- VIEW|CREATE|EDIT|SUBMIT|APPROVE|CANCEL|AMEND|EXPORT|PRINT|SHARE|QR_OVERRIDE
  hidden_fields   text[] NOT NULL DEFAULT ARRAY[]::text[],
  record_scope    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, company_id)
);

CREATE TABLE password_reset_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES tenant_users(id),
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL, -- 15 min TTL
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Tenant-owner approval required for destructive delete (+ 7-day grace window, Q36)
CREATE TABLE pending_deletion_requests (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                uuid NOT NULL REFERENCES tenants(id),
  company_id               uuid REFERENCES companies(id),
  requested_by_admin_id    uuid REFERENCES platform_admins(id),
  requested_by_owner_id    uuid REFERENCES tenant_users(id),
  approved_by_owner_id     uuid REFERENCES tenant_users(id),
  backup_export_id         uuid,
  reason                   text NOT NULL,
  status                   text NOT NULL DEFAULT 'AWAITING_OWNER_APPROVAL'
                           CHECK (status IN ('AWAITING_OWNER_APPROVAL', 'COOLING_OFF', 'CANCELLED', 'EXECUTED')),
  grace_expires_at         timestamptz, -- +7 days after owner approval
  created_at               timestamptz NOT NULL DEFAULT now()
);

-- Support impersonation requests (SA-05: consent-gated, max 2h)
CREATE TABLE support_access_requests (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id),
  company_id           uuid NOT NULL REFERENCES companies(id),
  admin_id             uuid NOT NULL REFERENCES platform_admins(id),
  ticket_ref           text NOT NULL,
  reason               text NOT NULL,
  requested_minutes    smallint NOT NULL CHECK (requested_minutes BETWEEN 15 AND 120),
  approved_by_owner_id uuid REFERENCES tenant_users(id),
  status               text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACTIVE', 'DENIED', 'EXPIRED', 'REVOKED')),
  expires_at           timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now()
);

-- =============================================================================
-- UNIVERSAL UoM MASTER & DUAL-UoM ITEMS
-- =============================================================================
CREATE TABLE uom_master (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid, -- NULL = global pre-seeded standard unit
  company_id   uuid,
  code         text NOT NULL,
  label        text NOT NULL,
  category     text NOT NULL CHECK (category IN ('WEIGHT', 'LENGTH', 'AREA', 'VOLUME', 'COUNT', 'PACKAGING', 'TIME', 'CUSTOM')),
  base_factor  numeric(18,8) NOT NULL DEFAULT 1 CHECK (base_factor > 0),
  decimal_prec smallint NOT NULL DEFAULT 2 CHECK (decimal_prec BETWEEN 0 AND 6),
  is_system    boolean NOT NULL DEFAULT false,
  UNIQUE NULLS NOT DISTINCT (company_id, code)
);

CREATE TABLE parties (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  company_id            uuid NOT NULL REFERENCES companies(id),
  party_type            text NOT NULL CHECK (party_type IN ('SUPPLIER', 'CUSTOMER', 'JOB_WORKER', 'TRANSPORTER', 'BOTH')),
  name                  text NOT NULL,
  gstin                 text,
  pan                   text,
  email                 text,
  phone                 text,
  payment_terms_days    smallint NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0),
  credit_limit_inr      numeric(18,4),
  -- MSME Sec 43B(h) support
  msme_category         text NOT NULL DEFAULT 'NONE' CHECK (msme_category IN ('NONE', 'MICRO', 'SMALL', 'MEDIUM')),
  udyam_number          text,
  msme_written_agmt     boolean NOT NULL DEFAULT false, -- true = max 45 days, false = 15 days
  is_trusted_qc_exempt  boolean NOT NULL DEFAULT false,
  bank_details_json     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_parties_company_type ON parties(company_id, party_type);

CREATE TABLE items (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid NOT NULL REFERENCES tenants(id),
  company_id              uuid NOT NULL REFERENCES companies(id),
  sku                     text NOT NULL,
  name                    text NOT NULL,
  item_type               text NOT NULL CHECK (item_type IN ('RAW_MATERIAL', 'SEMI_FINISHED', 'FINISHED', 'PACKING', 'CONSUMABLE', 'SCRAP', 'SERVICE', 'TRADING')),
  hsn_sac_code            text,
  gst_rate_pct            numeric(6,3) NOT NULL DEFAULT 18 CHECK (gst_rate_pct BETWEEN 0 AND 28),
  primary_uom_id          uuid NOT NULL REFERENCES uom_master(id),
  -- Dual-UoM / Catch-weight (enabled via company policy toggle)
  dual_uom_enabled        boolean NOT NULL DEFAULT false,
  secondary_uom_id        uuid REFERENCES uom_master(id),
  nominal_conv_factor     numeric(18,6) CHECK (nominal_conv_factor IS NULL OR nominal_conv_factor > 0),
  costing_method          text NOT NULL DEFAULT 'WEIGHTED_AVG' CHECK (costing_method IN ('WEIGHTED_AVG', 'FIFO', 'SPECIFIC_BATCH', 'STANDARD', 'JOB_PROCESS')),
  standard_cost_inr       numeric(18,6),
  reorder_level           numeric(18,4) NOT NULL DEFAULT 0,
  negative_stock_override text CHECK (negative_stock_override IN ('BLOCK', 'WARN_AND_ALLOW')),
  custom_fields_json      jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active               boolean NOT NULL DEFAULT true,
  UNIQUE (company_id, sku)
);

-- =============================================================================
-- APPLY DUAL-LEVEL ROW LEVEL SECURITY (tenant_id AND company_id)
-- =============================================================================
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'company_subscriptions', 'company_usage_meters', 'plants', 'warehouses',
    'locations', 'user_company_memberships', 'parties', 'items', 'support_access_requests'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format($p$
      CREATE POLICY %I_tenant_company_iso ON %I
      USING (
        tenant_id = app_current_tenant_id()
        AND company_id = ANY(app_allowed_company_ids())
      )
      WITH CHECK (
        tenant_id = app_current_tenant_id()
        AND company_id = app_current_active_company_id()
      );
    $p$, tbl, tbl);
  END LOOP;
END $$;

ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE companies FORCE ROW LEVEL SECURITY;
CREATE POLICY companies_tenant_iso ON companies
  USING (tenant_id = app_current_tenant_id() AND id = ANY(app_allowed_company_ids()))
  WITH CHECK (tenant_id = app_current_tenant_id());

ALTER TABLE tenant_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_users FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_users_iso ON tenant_users
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
