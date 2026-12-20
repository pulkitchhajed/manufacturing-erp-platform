-- =============================================================================
-- 002_flow_qr_ledgers_and_audit.sql
-- Manufacturing ERP Platform (PRD v4.0 / Architecture v1.3)
-- Versioned DAG Flow Builder, Documents, Job Work / ITC-04, Signed QR Labels
-- & Mandatory Scan Proofs, Immutable Stock & Double-Entry Accounting Ledgers,
-- Hash-Chained Audit Edit Log (Companies Act Rule 3(1)), Outbox & Backup Manifests.
-- =============================================================================

-- =============================================================================
-- FLOW, ROUTING & METADATA ENGINE (Versioned Branching DAG)
-- =============================================================================
CREATE TABLE flow_definitions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  company_id        uuid NOT NULL REFERENCES companies(id),
  doc_type          text NOT NULL, -- PURCHASE_CYCLE | PRODUCTION_ROUTING | SALES_CYCLE | JOB_WORK | ACCOUNTS
  name              text NOT NULL,
  live_version_id   uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, doc_type, name)
);

CREATE TABLE flow_versions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  company_id         uuid NOT NULL REFERENCES companies(id),
  flow_definition_id uuid NOT NULL REFERENCES flow_definitions(id),
  version_number     integer NOT NULL CHECK (version_number > 0),
  status             text NOT NULL CHECK (status IN ('DRAFT', 'LIVE', 'ARCHIVED')),
  graph_json         jsonb NOT NULL, -- DAG { schemaVersion, entryNodeId, nodes[], edges[] }
  published_by_id    uuid REFERENCES tenant_users(id),
  published_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (flow_definition_id, version_number)
);

CREATE TABLE custom_field_defs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  company_id  uuid NOT NULL REFERENCES companies(id),
  entity_type text NOT NULL,
  field_key   text NOT NULL,
  label       text NOT NULL,
  data_type   text NOT NULL CHECK (data_type IN ('TEXT', 'NUMBER', 'UOM_QTY', 'SELECT', 'DATE', 'PHOTO', 'SIGNATURE', 'PARTY_REF', 'MACHINE_REF')),
  options_json jsonb,
  is_active   boolean NOT NULL DEFAULT true,
  UNIQUE (company_id, entity_type, field_key)
);

CREATE TABLE saved_reports (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  company_id      uuid NOT NULL REFERENCES companies(id),
  name            text NOT NULL,
  doc_type        text NOT NULL,
  config_json     jsonb NOT NULL,
  -- Hard-checked during flow publish: removing a referenced field BLOCKS publish (Q19)!
  required_fields text[] NOT NULL DEFAULT ARRAY[]::text[],
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- =============================================================================
-- FINANCIAL YEARS, DOCUMENTS & JOB WORK (GST Sec 143 / ITC-04)
-- =============================================================================
CREATE TABLE financial_years (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  company_id  uuid NOT NULL REFERENCES companies(id),
  code        text NOT NULL, -- e.g., '26-27'
  start_date  date NOT NULL,
  end_date    date NOT NULL CHECK (end_date > start_date),
  is_locked   boolean NOT NULL DEFAULT false,
  UNIQUE (company_id, code)
);

CREATE TABLE documents (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  company_id        uuid NOT NULL REFERENCES companies(id),
  financial_year_id uuid NOT NULL REFERENCES financial_years(id),
  plant_id          uuid REFERENCES plants(id),
  doc_type          text NOT NULL,
  doc_number        text NOT NULL, -- GST Rule 46: <= 16 chars for TAX_INVOICE
  doc_date          date NOT NULL,
  party_id          uuid REFERENCES parties(id),
  flow_version_id   uuid REFERENCES flow_versions(id),
  current_node_id   text,
  status            text NOT NULL DEFAULT 'DRAFT',
  source_doc_id     uuid REFERENCES documents(id),
  taxable_total     numeric(18,4) NOT NULL DEFAULT 0,
  tax_total         numeric(18,4) NOT NULL DEFAULT 0,
  grand_total       numeric(18,4) NOT NULL DEFAULT 0,
  -- GST e-Invoice / e-Way Bill lock metadata
  irn_number        text,
  irn_ack_no        text,
  irn_generated_at  timestamptz,
  irn_qr_payload    text,
  eway_bill_no      text,
  custom_fields_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key   text UNIQUE,
  created_by_id     uuid REFERENCES tenant_users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, doc_type, financial_year_id, doc_number),
  CHECK (doc_type <> 'TAX_INVOICE' OR char_length(doc_number) <= 16)
);
CREATE INDEX idx_docs_company_type_date ON documents(company_id, doc_type, doc_date);

CREATE TABLE document_lines (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id),
  company_id           uuid NOT NULL REFERENCES companies(id),
  document_id          uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  line_no              integer NOT NULL,
  item_id              uuid REFERENCES items(id),
  description          text,
  hsn_sac_code         text,
  primary_qty          numeric(18,4) NOT NULL CHECK (primary_qty >= 0),
  primary_uom_id       uuid REFERENCES uom_master(id),
  secondary_qty        numeric(18,4),
  secondary_uom_id     uuid REFERENCES uom_master(id),
  unit_rate            numeric(18,6) NOT NULL DEFAULT 0,
  taxable_amount       numeric(18,4) NOT NULL DEFAULT 0,
  gst_rate_pct         numeric(6,3) NOT NULL DEFAULT 0,
  cgst_amount          numeric(18,4) NOT NULL DEFAULT 0,
  sgst_amount          numeric(18,4) NOT NULL DEFAULT 0,
  igst_amount          numeric(18,4) NOT NULL DEFAULT 0,
  line_total           numeric(18,4) NOT NULL DEFAULT 0,
  batch_code           text,
  custom_fields_json   jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (document_id, line_no)
);

CREATE TABLE job_work_challans (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id),
  company_id           uuid NOT NULL REFERENCES companies(id),
  document_id          uuid NOT NULL UNIQUE REFERENCES documents(id),
  pattern              text NOT NULL CHECK (pattern IN (
    'STANDARD_OUT_RETURN', 'VENDOR_TO_VENDOR', 'OVERFLOW_SPLIT', 'VENDOR_SUPPLIED_MATL', 'SCRAP_RETAINED_OR_SOLD'
  )),
  from_vendor_party_id uuid REFERENCES parties(id), -- populated for Vendor A -> Vendor B
  to_vendor_party_id   uuid NOT NULL REFERENCES parties(id),
  material_type        text NOT NULL CHECK (material_type IN ('INPUT', 'CAPITAL_GOOD')),
  challan_date         date NOT NULL,
  itc04_due_date       date NOT NULL, -- +1 yr inputs / +3 yr capital goods
  allowed_loss_pct     numeric(6,3) NOT NULL DEFAULT 0,
  scrap_mode           text NOT NULL DEFAULT 'RETURN_TO_FACTORY' CHECK (scrap_mode IN ('RETURN_TO_FACTORY', 'KEEP_FREE', 'DEDUCT_OR_SELL')),
  challan_qr_code      text NOT NULL UNIQUE, -- printed on outward challan (Q46)
  status               text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PARTIALLY_RETURNED', 'CLOSED', 'OVERDUE_DEEMED_SUPPLY')),
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_jw_itc04_due ON job_work_challans(company_id, itc04_due_date) WHERE status IN ('OPEN', 'PARTIALLY_RETURNED');

-- =============================================================================
-- SIGNED QR LABELS & MANDATORY SCAN PROOFS (QR + Typed Qty ALWAYS)
-- =============================================================================
CREATE TABLE stock_labels (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  company_id       uuid NOT NULL REFERENCES companies(id),
  label_code       text NOT NULL UNIQUE, -- e.g., LB-2612-00491
  qr_payload       text NOT NULL UNIQUE, -- ERP1:<label_code>:<8-char-hmac>
  item_id          uuid NOT NULL REFERENCES items(id),
  batch_code       text NOT NULL,
  parent_label_id  uuid REFERENCES stock_labels(id), -- split/remnant genealogy!
  current_loc_id   uuid REFERENCES locations(id),
  initial_qty      numeric(18,4) NOT NULL CHECK (initial_qty > 0),
  remaining_qty    numeric(18,4) NOT NULL CHECK (remaining_qty >= 0),
  uom_id           uuid NOT NULL REFERENCES uom_master(id),
  status           text NOT NULL DEFAULT 'PRINTED' CHECK (status IN ('PRINTED', 'ACTIVE', 'PARTIALLY_CONSUMED', 'CONSUMED', 'VOID', 'REPLACED')),
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_labels_company_item_batch ON stock_labels(company_id, item_id, batch_code);

CREATE TABLE qr_scan_proofs (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id),
  company_id           uuid NOT NULL REFERENCES companies(id),
  document_id          uuid REFERENCES documents(id),
  label_id             uuid REFERENCES stock_labels(id),
  bin_qr_code          text,
  scanned_payload      text,
  typed_qty            numeric(18,4) NOT NULL CHECK (typed_qty > 0), -- QR + typing ALWAYS (Q43)
  uom_id               uuid NOT NULL REFERENCES uom_master(id),
  -- Damaged-label controlled override (Shift Supervisor / Store Manager / Owner)
  is_override          boolean NOT NULL DEFAULT false,
  override_reason      text,
  override_photo_s3    text,
  approved_by_user_id  uuid REFERENCES tenant_users(id),
  scanned_by_user_id   uuid NOT NULL REFERENCES tenant_users(id),
  idempotency_key      text UNIQUE,
  scanned_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (is_override = false AND label_id IS NOT NULL AND scanned_payload IS NOT NULL)
    OR (is_override = true AND override_reason IS NOT NULL AND override_photo_s3 IS NOT NULL AND approved_by_user_id IS NOT NULL)
  )
);

-- =============================================================================
-- IMMUTABLE STOCK LEDGER, BALANCES & STAGE-WISE TRACKER
-- =============================================================================
CREATE TABLE stock_ledger (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  company_id      uuid NOT NULL REFERENCES companies(id),
  document_id     uuid NOT NULL REFERENCES documents(id),
  location_id     uuid NOT NULL REFERENCES locations(id),
  item_id         uuid NOT NULL REFERENCES items(id),
  batch_code      text NOT NULL,
  label_id        uuid REFERENCES stock_labels(id),
  scan_proof_id   uuid REFERENCES qr_scan_proofs(id),
  qty_delta       numeric(18,4) NOT NULL CHECK (qty_delta <> 0),
  unit_cost_inr   numeric(18,6) NOT NULL DEFAULT 0,
  value_delta_inr numeric(18,4) NOT NULL DEFAULT 0,
  reversal_of_id  uuid REFERENCES stock_ledger(id),
  idempotency_key text UNIQUE,
  posted_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_stock_ledger_lookup ON stock_ledger(company_id, item_id, location_id, batch_code, posted_at);

CREATE TABLE stock_balances (
  company_id      uuid NOT NULL REFERENCES companies(id),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  location_id     uuid NOT NULL REFERENCES locations(id),
  item_id         uuid NOT NULL REFERENCES items(id),
  batch_code      text NOT NULL,
  on_hand_qty     numeric(18,4) NOT NULL DEFAULT 0,
  reserved_qty    numeric(18,4) NOT NULL DEFAULT 0,
  avg_unit_cost   numeric(18,6) NOT NULL DEFAULT 0,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, location_id, item_id, batch_code)
);

CREATE TABLE stage_movements (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  company_id   uuid NOT NULL REFERENCES companies(id),
  document_id  uuid NOT NULL REFERENCES documents(id),
  item_id      uuid NOT NULL REFERENCES items(id),
  batch_code   text NOT NULL,
  from_stage   text,
  to_stage     text NOT NULL,
  location_id  uuid REFERENCES locations(id),
  qty          numeric(18,4) NOT NULL CHECK (qty > 0),
  entered_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_stage_item_batch ON stage_movements(company_id, to_stage, entered_at);

-- =============================================================================
-- IMMUTABLE DOUBLE-ENTRY ACCOUNTING (Deferred Dr = Cr Trigger)
-- =============================================================================
CREATE TABLE accounts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  company_id   uuid NOT NULL REFERENCES companies(id),
  code         text NOT NULL,
  name         text NOT NULL,
  account_type text NOT NULL CHECK (account_type IN ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE')),
  sub_type     text, -- e.g., AR_CONTROL, AP_CONTROL, GRNI, INVENTORY, GST_INPUT, GST_OUTPUT, TDS_PAYABLE, ABNORMAL_LOSS
  parent_id    uuid REFERENCES accounts(id),
  is_system    boolean NOT NULL DEFAULT false,
  UNIQUE (company_id, code)
);

CREATE TABLE journal_entries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  company_id      uuid NOT NULL REFERENCES companies(id),
  financial_year_id uuid NOT NULL REFERENCES financial_years(id),
  document_id     uuid REFERENCES documents(id),
  entry_number    text NOT NULL,
  entry_date      date NOT NULL,
  voucher_type    text NOT NULL CHECK (voucher_type IN ('AUTO_POST', 'PAYMENT', 'RECEIPT', 'JOURNAL', 'CONTRA', 'REVERSAL', 'OPENING')),
  narration       text,
  reversal_of_id  uuid REFERENCES journal_entries(id),
  idempotency_key text UNIQUE,
  posted_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, financial_year_id, entry_number)
);

CREATE TABLE journal_lines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  company_id       uuid NOT NULL REFERENCES companies(id),
  journal_entry_id uuid NOT NULL REFERENCES journal_entries(id),
  account_id       uuid NOT NULL REFERENCES accounts(id),
  party_id         uuid REFERENCES parties(id),
  cost_centre_id   uuid,
  debit            numeric(18,4) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit           numeric(18,4) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE INDEX idx_jlines_entry ON journal_lines(journal_entry_id);
CREATE INDEX idx_jlines_account_party ON journal_lines(company_id, account_id, party_id);

-- Enforce balanced double-entry on COMMIT
CREATE OR REPLACE FUNCTION assert_journal_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_entry_id uuid := COALESCE(NEW.journal_entry_id, OLD.journal_entry_id);
  v_dr numeric(18,4);
  v_cr numeric(18,4);
BEGIN
  SELECT COALESCE(SUM(debit), 0), COALESCE(SUM(credit), 0)
    INTO v_dr, v_cr
    FROM journal_lines WHERE journal_entry_id = v_entry_id;
  IF v_dr <> v_cr THEN
    RAISE EXCEPTION 'UNBALANCED_JOURNAL: entry % has debit=% credit=%', v_entry_id, v_dr, v_cr;
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER trg_journal_balance_check
  AFTER INSERT OR UPDATE OR DELETE ON journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_journal_balanced();

-- Block mutation/deletion of posted ledger rows (reversal-only!)
CREATE OR REPLACE FUNCTION forbid_ledger_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_LEDGER: % on % is prohibited; post a reversal entry instead', TG_OP, TG_TABLE_NAME;
END $$;

CREATE TRIGGER trg_no_mut_journal_entries BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER trg_no_mut_journal_lines   BEFORE UPDATE OR DELETE ON journal_lines   FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER trg_no_mut_stock_ledger    BEFORE UPDATE OR DELETE ON stock_ledger    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

-- =============================================================================
-- COMPANIES ACT RULE 3(1) HASH-CHAINED AUDIT EDIT LOG (8-YR RETENTION)
-- =============================================================================
CREATE TABLE audit_events (
  id                  bigserial PRIMARY KEY,
  tenant_id           uuid NOT NULL,
  company_id          uuid,
  actor_type          text NOT NULL CHECK (actor_type IN ('TENANT_USER', 'PLATFORM_ADMIN', 'SYSTEM')),
  actor_id            uuid,
  impersonated_by_id  uuid,
  action              text NOT NULL,
  entity_type         text NOT NULL,
  entity_id           text NOT NULL,
  old_values_json     jsonb,
  new_values_json     jsonb,
  prev_hash           char(64) NOT NULL,
  entry_hash          char(64) NOT NULL,
  occurred_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_company_time ON audit_events(company_id, occurred_at DESC);
CREATE TRIGGER trg_no_mut_audit_events BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

-- =============================================================================
-- TRANSACTIONAL OUTBOX & HYBRID PER-COMPANY BACKUP ARCHIVES (Q10)
-- =============================================================================
CREATE TABLE outbox_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL,
  company_id      uuid,
  event_type      text NOT NULL,
  payload_json    jsonb NOT NULL,
  status          text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'DONE', 'DEAD_LETTER')),
  attempts        smallint NOT NULL DEFAULT 0,
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  processed_at    timestamptz
);
CREATE INDEX idx_outbox_pending ON outbox_events(created_at) WHERE status = 'PENDING';

CREATE TABLE company_backup_exports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  company_id       uuid NOT NULL REFERENCES companies(id),
  schema_version   text NOT NULL,
  s3_manifest_key  text NOT NULL,
  sha256_checksum  char(64) NOT NULL,
  size_bytes       bigint NOT NULL DEFAULT 0,
  status           text NOT NULL CHECK (status IN ('RUNNING', 'READY', 'FAILED', 'RESTORED_TO_SANDBOX')),
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- =============================================================================
-- APPLY DUAL-LEVEL ROW LEVEL SECURITY
-- =============================================================================
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'flow_definitions', 'flow_versions', 'custom_field_defs', 'saved_reports',
    'financial_years', 'documents', 'document_lines', 'job_work_challans',
    'stock_labels', 'qr_scan_proofs', 'stock_ledger', 'stock_balances',
    'stage_movements', 'accounts', 'journal_entries', 'journal_lines',
    'company_backup_exports'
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

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_events_iso ON audit_events
  USING (
    tenant_id = app_current_tenant_id()
    AND (company_id IS NULL OR company_id = ANY(app_allowed_company_ids()))
  )
  WITH CHECK (tenant_id = app_current_tenant_id());

-- Lock down runtime privileges
GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
REVOKE UPDATE, DELETE ON journal_entries, journal_lines, stock_ledger, audit_events FROM app_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
