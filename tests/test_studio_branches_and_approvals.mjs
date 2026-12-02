// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';

console.log('================================================================');
console.log('TESTES: BRANCHES, PÓS-APROVAÇÃO (G2) & CONCORRÊNCIA 409/423');
console.log('================================================================\n');

// 1. Garantia 2: escopo da branch no commit pós-aprovação
function resolveCommitApprovalStatus({ projectPhase, branchIsMain, branchStatus, canDirectEditMain }) {
  if (branchStatus !== 'open') {
    return { ok: false, status: 409, reason: 'Branch não está aberta (merged/archived/deleted).' };
  }
  if (branchIsMain && projectPhase === 'aprovado') {
    return { ok: true, approvalStatus: 'pending_review', createsPublicComment: true };
  }
  if (branchIsMain && !canDirectEditMain) {
    return { ok: false, status: 403, reason: 'Main protegida na fase atual; crie uma branch.' };
  }
  return { ok: true, approvalStatus: 'auto_accepted', createsPublicComment: false };
}

{
  const r1 = resolveCommitApprovalStatus({
    projectPhase: 'aprovado',
    branchIsMain: false,
    branchStatus: 'open',
    canDirectEditMain: false,
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.approvalStatus, 'auto_accepted');
  assert.equal(r1.createsPublicComment, false);
  console.log('✔ Garantia 2: Commit em branch secundária durante "aprovado" segue auto_accepted.');

  const r2 = resolveCommitApprovalStatus({
    projectPhase: 'aprovado',
    branchIsMain: true,
    branchStatus: 'open',
    canDirectEditMain: false,
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.approvalStatus, 'pending_review');
  assert.equal(r2.createsPublicComment, true);
  console.log('✔ Garantia 2: Commit na main durante "aprovado" gera pending_review + comentário público.');

  const r3 = resolveCommitApprovalStatus({
    projectPhase: 'elaboracao',
    branchIsMain: false,
    branchStatus: 'merged',
    canDirectEditMain: true,
  });
  assert.equal(r3.ok, false);
  assert.equal(r3.status, 409);
  console.log('✔ Branch mesclada torna-se somente leitura (409).');
}

// 2. Optimistic Locking no Canvas (409 Conflict / 423 Locked)
function evaluateCanvasSave({ phase, expectedVersion, currentVersion, forceOverwrite }) {
  if (phase === 'arquivado') return { ok: false, status: 423 };
  if (!forceOverwrite && expectedVersion !== currentVersion) return { ok: false, status: 409 };
  return { ok: true, nextVersion: currentVersion + 1 };
}

assert.equal(evaluateCanvasSave({ phase: 'arquivado', expectedVersion: 1, currentVersion: 1 }).status, 423);
assert.equal(evaluateCanvasSave({ phase: 'criacao', expectedVersion: 2, currentVersion: 3, forceOverwrite: false }).status, 409);
assert.equal(evaluateCanvasSave({ phase: 'criacao', expectedVersion: 2, currentVersion: 3, forceOverwrite: true }).nextVersion, 4);
console.log('✔ Optimistic locking do canvas retorna 423 (arquivado) e 409 (versão obsoleta).');

console.log('\n✅ Todos os testes de branches e aprovações passaram!');
