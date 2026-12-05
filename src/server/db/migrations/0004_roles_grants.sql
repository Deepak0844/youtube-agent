-- Least privilege for the runtime role. Runs as aistudio_owner (see infra/db-bootstrap.sql); fails if the roles do not exist.
-- Tables and sequences created by LATER migrations get app DML automatically (no TRUNCATE, REFERENCES or TRIGGER).
alter default privileges for role aistudio_owner in schema public grant select, insert, update, delete on tables to aistudio_app;
alter default privileges for role aistudio_owner in schema public grant usage, select on sequences to aistudio_app;

grant select, insert, update, delete on all tables in schema public to aistudio_app;
grant usage, select on all sequences in schema public to aistudio_app;

-- CHECKLIST for every future migration that adds a table: the default above gives the app full DML. A ledger-like table
-- (audit, history, money) must get an explicit `revoke update, delete, truncate ... from aistudio_app`. spend_intents and
-- upload_log keep full DML on purpose (they are mutable state machines), as does everything else not listed below.
-- Tighten: audit history is append-only for the app; the migration ledger is read-only.
revoke update, delete, truncate on audit_log from aistudio_app;
revoke insert, update, delete, truncate on schema_migrations from aistudio_app;
