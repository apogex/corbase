#!/usr/bin/env bash
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
DO \$\$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'health_writer') THEN
        CREATE ROLE health_writer LOGIN PASSWORD '${POSTGRES_WRITER_PASSWORD}';
    END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'health_ro') THEN
        CREATE ROLE health_ro LOGIN PASSWORD '${POSTGRES_RO_PASSWORD}';
    END IF;
END
\$\$;

ALTER ROLE health_ro SET default_transaction_read_only = on;
ALTER ROLE health_ro SET statement_timeout = '5s';

GRANT CONNECT ON DATABASE ${POSTGRES_DB} TO health_writer, health_ro;
GRANT USAGE, CREATE ON SCHEMA public TO health_writer;
GRANT USAGE ON SCHEMA public TO health_ro;

ALTER DEFAULT PRIVILEGES FOR ROLE ${POSTGRES_USER} IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO health_writer;
ALTER DEFAULT PRIVILEGES FOR ROLE ${POSTGRES_USER} IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO health_writer;

ALTER DEFAULT PRIVILEGES FOR ROLE ${POSTGRES_USER} IN SCHEMA public
    GRANT SELECT ON TABLES TO health_ro;
EOSQL
