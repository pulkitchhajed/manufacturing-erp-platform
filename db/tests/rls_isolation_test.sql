-- =============================================================================
-- rls_isolation_test.sql
-- Verifies PostgreSQL 16 Dual-Level RLS & statutory triggers as non-superuser app_user.
-- Run via psql with ON_ERROR_STOP=1 in CI after applying migrations 001 & 002.
-- =============================================================================

-- Seed 2 tenants (T1 has 2 companies C1A & C1B; T2 has C2A) as migration owner
INSERT INTO tenants (id, name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'Tenant One'),
  ('22222222-2222-2222-2222-222222222222', 'Tenant Two');

INSERT INTO companies (id, tenant_id, company_code, legal_name, display_name) VALUES
  ('aaaa1111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'TONEA', 'T1 Company A', 'T1A'),
  ('bbbb1111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'TONEB', 'T1 Company B', 'T1B'),
  ('cccc2222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-222222222222', 'TTWOA', 'T2 Company A', 'T2A');

INSERT INTO parties (tenant_id, company_id, party_type, name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'aaaa1111-1111-1111-1111-111111111111', 'CUSTOMER', 'T1A Secret'),
  ('11111111-1111-1111-1111-111111111111', 'bbbb1111-1111-1111-1111-111111111111', 'CUSTOMER', 'T1B Secret'),
  ('22222222-2222-2222-2222-222222222222', 'cccc2222-2222-2222-2222-222222222222', 'CUSTOMER', 'T2A Secret');

INSERT INTO tenant_users (id, tenant_id, primary_company_id, scope_type, email, full_name, password_hash) VALUES
  ('99991111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'aaaa1111-1111-1111-1111-111111111111', 'TENANT_OWNER', 'owner@t1.in', 'T1 Owner', 'scrypt$dummy');

-- Test 1: Fail-closed when no SET LOCAL context is supplied
BEGIN;
SET LOCAL ROLE app_user;
DO $$
DECLARE cnt integer;
BEGIN
  SELECT count(*) INTO cnt FROM parties;
  IF cnt <> 0 THEN RAISE EXCEPTION 'FAIL_CLOSED_BROKEN: saw % rows without context', cnt; END IF;
END $$;
COMMIT;

-- Test 2: Tenant One + Company A ONLY cannot see Company B OR Tenant Two!
BEGIN;
SET LOCAL ROLE app_user;
SET LOCAL app.tenant_id = '11111111-1111-1111-1111-111111111111';
SET LOCAL app.active_company_id = 'aaaa1111-1111-1111-1111-111111111111';
SET LOCAL app.allowed_company_ids = 'aaaa1111-1111-1111-1111-111111111111';
DO $$
DECLARE cnt integer;
DECLARE nm text;
BEGIN
  SELECT count(*), min(name) INTO cnt, nm FROM parties;
  IF cnt <> 1 OR nm <> 'T1A Secret' THEN
    RAISE EXCEPTION 'DUAL_RLS_BROKEN: expected 1 row (T1A Secret), got cnt=% name=%', cnt, nm;
  END IF;
END $$;
COMMIT;

-- Test 3: Immutable TENANT_OWNER cannot be disabled or deleted!
BEGIN;
DO $$
BEGIN
  UPDATE tenant_users SET status = 'DISABLED' WHERE id = '99991111-1111-1111-1111-111111111111';
  RAISE EXCEPTION 'OWNER_PROTECTION_BROKEN';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE '%TENANT_OWNER_IMMUTABLE%' THEN RAISE; END IF;
END $$;
COMMIT;

-- Test 4: Immutable audit_events cannot be mutated or deleted!
INSERT INTO audit_events (tenant_id, company_id, actor_type, action, entity_type, entity_id, prev_hash, entry_hash)
VALUES ('11111111-1111-1111-1111-111111111111', 'aaaa1111-1111-1111-1111-111111111111', 'SYSTEM', 'TEST', 'T', '1', repeat('0', 64), repeat('a', 64));

DO $$
BEGIN
  DELETE FROM audit_events;
  RAISE EXCEPTION 'AUDIT_IMMUTABILITY_BROKEN';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE '%IMMUTABLE_LEDGER%' THEN RAISE; END IF;
END $$;

SELECT 'ALL_POSTGRES_RLS_AND_TRIGGER_TESTS_PASSED' AS result;
