#!/usr/bin/env bash
# =============================================================================
# One-command bootstrap for AWS EC2 / Lightsail (ap-south-1 Mumbai)
# Usage: bash infra/setup-prod.sh app.yourdomain.in admin.yourdomain.in
# =============================================================================
set -euo pipefail

APP_DOMAIN="${1:-app.yourdomain.in}"
ADMIN_DOMAIN="${2:-admin.yourdomain.in}"

if [ ! -f .env ]; then
  echo "Generating .env with cryptographically strong secrets..."
  cp .env.example .env
  QR_SEC="$(openssl rand -hex 32)"
  SESS_SEC="$(openssl rand -hex 32)"
  sed -i "s|^QR_HMAC_SECRET=.*|QR_HMAC_SECRET=${QR_SEC}|" .env
  sed -i "s|^SESSION_SIGNING_SECRET=.*|SESSION_SIGNING_SECRET=${SESS_SEC}|" .env
  echo "POSTGRES_DB=erp_prod" >> .env
  echo "POSTGRES_USER=erp_owner" >> .env
  echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" >> .env
  echo "REDIS_PASSWORD=$(openssl rand -hex 24)" >> .env
  echo "APP_ALLOWED_ORIGIN=https://${APP_DOMAIN}" >> .env
  echo "ADMIN_ALLOWED_ORIGIN=https://${ADMIN_DOMAIN}" >> .env
fi

sed -i "s|app.yourdomain.in|${APP_DOMAIN}|g" infra/nginx.conf
sed -i "s|admin.yourdomain.in|${ADMIN_DOMAIN}|g" infra/nginx.conf

echo "Starting PostgreSQL 16, Redis 7, Tenant API, Super Admin API & Nginx..."
docker compose -f infra/docker-compose.prod.yml up -d --build

echo "Waiting for Postgres health..."
sleep 6

echo "Applying SQL migrations & 29-unit UoM seed..."
docker compose -f infra/docker-compose.prod.yml exec -T postgres \
  psql -U erp_owner -d erp_prod -v ON_ERROR_STOP=1 -f - < db/migrations/001_core_platform_and_rls.sql
docker compose -f infra/docker-compose.prod.yml exec -T postgres \
  psql -U erp_owner -d erp_prod -v ON_ERROR_STOP=1 -f - < db/migrations/002_flow_qr_ledgers_and_audit.sql
docker compose -f infra/docker-compose.prod.yml exec -T postgres \
  psql -U erp_owner -d erp_prod -v ON_ERROR_STOP=1 -f - < db/seed/001_uom_seed.sql

echo "Done! Next steps:"
echo "  1. Check https://${APP_DOMAIN}/health and https://${ADMIN_DOMAIN}/health"
echo "  2. Enroll TOTP MFA on admin@erphq.in immediately and rotate default passwords"
echo "  3. Swap GST/Email Sandbox keys in .env when live accounts are approved"
