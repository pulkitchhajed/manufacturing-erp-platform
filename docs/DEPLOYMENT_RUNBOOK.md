# India (`ap-south-1`) Production Deployment Runbook

> **Estimated lean infra cost:** ~**\$60–\$150/month** on AWS Lightsail / EC2 `t4g.medium` (Mumbai `ap-south-1`) + automated EBS/RDS snapshots.

## 1. Prerequisites (Owner Inputs)
1. **Domain DNS:** Two separate subdomains pointing to your server IP:
   - `app.yourdomain.in` (Tenant ERP)
   - `admin.yourdomain.in` (Isolated Super Admin Control Plane)
2. **TLS Certificates:** Issue via Certbot (`certbot certonly --standalone -d app.yourdomain.in -d admin.yourdomain.in`).
3. **Secrets (`.env` copied from `.env.example`):**
   - `POSTGRES_PASSWORD`, `REDIS_PASSWORD`
   - `QR_HMAC_SECRET` (>= 32 random bytes — server refuses to boot in `production` if missing/weak!)
   - `APP_ALLOWED_ORIGIN=https://app.yourdomain.in`
   - `ADMIN_ALLOWED_ORIGIN=https://admin.yourdomain.in`
   - `ADMIN_IP_ALLOWLIST=<your office/VPN IP>`
   - Live provider keys: **GST GSP/ASP** (`GST_CLIENT_ID`, `GST_CLIENT_SECRET`), **SES/Postmark SMTP**, **S3 `ap-south-1`**.

## 2. Deploy
```bash
git clone https://github.com/pulkitchhajed/manufacturing-erp-platform.git
cd manufacturing-erp-platform
cp .env.example .env   # fill real secrets
docker compose -f infra/docker-compose.prod.yml up -d --build
```

## 3. Apply Migrations, Seed & Verify Dual-RLS
```bash
docker compose -f infra/docker-compose.prod.yml exec -T postgres \
  psql -U erp_owner -d erp_prod -v ON_ERROR_STOP=1 -f - < db/migrations/001_core_platform_and_rls.sql
docker compose -f infra/docker-compose.prod.yml exec -T postgres \
  psql -U erp_owner -d erp_prod -v ON_ERROR_STOP=1 -f - < db/migrations/002_flow_qr_ledgers_and_audit.sql
docker compose -f infra/docker-compose.prod.yml exec -T postgres \
  psql -U erp_owner -d erp_prod -v ON_ERROR_STOP=1 -f - < db/seed/001_uom_seed.sql
```

## 4. Mandatory Day-1 Go-Live Checklist
- [ ] Enroll **RFC 6238 TOTP MFA** on `admin@erphq.in` immediately (`POST /admin/mfa/enroll` → scan QR → `POST /admin/mfa/enable`) and rotate default passwords!
- [ ] Verify `https://app.yourdomain.in/health` and `https://admin.yourdomain.in/health` return `200 OK`.
- [ ] Verify **zero** cross-tenant/cross-company leakage using `db/tests/rls_isolation_test.sql` on staging.
- [ ] Complete Indian Practising CA sign-off ([CA_SIGNOFF_CHECKLIST.md](CA_SIGNOFF_CHECKLIST.md)).
- [ ] Schedule nightly encrypted `pg_dump` + per-company archive export to S3 `ap-south-1` and run quarterly restore drill.
