// Este programa é um software livre (Licença AGPLv3)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

console.log('================================================================');
console.log('TESTES POSTGRES SQL/RLS & TRIGGERS (M7.2)');
console.log('================================================================\n');

const sqlPath = path.resolve(process.cwd(), 'tests/sql/test_studio_rls_and_triggers.sql');
const migrationPath = path.resolve(process.cwd(), 'supabase/migrations/newsqls/20_org_hierarchy_and_studio_projects.sql');
const migration25Path = path.resolve(process.cwd(), 'supabase/migrations/newsqls/25_studio_branches_rls_and_owner.sql');
const migration26Path = path.resolve(process.cwd(), 'supabase/migrations/newsqls/26_studio_projects_visibility.sql');

if (!fs.existsSync(migrationPath) || !fs.existsSync(migration25Path) || !fs.existsSync(migration26Path)) {
  console.error('❌ Migration 20, 25 ou 26 não encontrada.');
  process.exit(1);
}

const dbUrl = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL;
if (!dbUrl) {
  console.log('ℹ️ DATABASE_URL / SUPABASE_DB_URL não definido neste ambiente; executando validação estática das garantias SQL...');
  const sql = fs.readFileSync(migrationPath, 'utf8');
  const required = [
    'trg_01_sync_member_org_role_from_hierarchy',
    'trg_cascade_role_level_to_members',
    'transfer_organization_ownership',
    'studio_publish_audit_log',
    'user_id <> OLD.owner_user_id',
  ];
  for (const token of required) {
    if (!sql.includes(token)) {
      console.error(`❌ Token obrigatório ausente na migration 20: ${token}`);
      process.exit(1);
    }
  }

  const sql25 = fs.readFileSync(migration25Path, 'utf8');
  const required25 = [
    'is_org_admin_of_project',
    'owner_user_id',
    'assigned_to_member_id',
    'uq_sdb_owner_per_document',
    'Org members insert own or admin studio branches',
    'Org members insert commits on own branch or admin',
  ];
  for (const token of required25) {
    if (!sql25.includes(token)) {
      console.error(`❌ Token obrigatório ausente na migration 25: ${token}`);
      process.exit(1);
    }
  }

  const sql26 = fs.readFileSync(migration26Path, 'utf8');
  const required26 = [
    'can_view_project',
    'SECURITY DEFINER',
    'chk_subteam_visibility_needs_subteam_id',
    'projects_select_visibility',
    'branches_visibility_via_project',
    'commits_visibility_via_project',
    'comments_update_via_project',
    'author_id = auth.uid()',
  ];
  for (const token of required26) {
    if (!sql26.includes(token)) {
      console.error(`❌ Token obrigatório ausente na migration 26: ${token}`);
      process.exit(1);
    }
  }

  console.log('✔ Validação estática das migrations 20, 25 e 26 passou (5 + 6 + 8 garantias presentes).');
  process.exit(0);
}

try {
  execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-f', sqlPath], { stdio: 'inherit' });
  console.log('✔ Testes SQL/RLS executados no Postgres com sucesso!');
} catch (err) {
  console.error('❌ Falha ao executar teste SQL no Postgres:', err?.message || err);
  process.exit(1);
}
