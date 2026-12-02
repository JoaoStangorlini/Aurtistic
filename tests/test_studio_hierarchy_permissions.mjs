// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';

console.log('================================================================');
console.log('TESTES: HIERARQUIA, PRECEDÊNCIA DE CAPACIDADES & TRAVA P7-A');
console.log('================================================================\n');

// Espelho puro da matriz de precedência definida em studio-projects-actions.ts
function computeCapabilities({ isOwner, isAdmin, role, isSubteamLead, project, userId }) {
  const canApproveIdea = isOwner || isAdmin || Boolean(role?.can_approve_idea) || isSubteamLead;
  const canApproveScript =
    isOwner ||
    isAdmin ||
    Boolean(role?.can_approve_script) ||
    isSubteamLead ||
    Boolean(project?.script_approver_member_id && project.script_approver_member_id === userId);
  const canApproveCreation =
    isOwner ||
    isAdmin ||
    Boolean(role?.can_approve_creation) ||
    isSubteamLead ||
    Boolean(project?.visual_approver_member_id && project.visual_approver_member_id === userId);
  const canApproveFinal = isOwner || isAdmin || Boolean(role?.can_approve_final);
  const canApprovePostCommit = isOwner || isAdmin || Boolean(role?.can_approve_post_commit);
  const canDirectEditMain = isOwner || isAdmin || Boolean(role?.can_direct_edit_main);
  const canOverridePublish = isOwner || isAdmin;

  return {
    canApproveIdea,
    canApproveScript,
    canApproveCreation,
    canApproveFinal,
    canApprovePostCommit,
    canDirectEditMain,
    canOverridePublish,
  };
}

// 1. Membro comum sem cargo especial
{
  const caps = computeCapabilities({
    isOwner: false,
    isAdmin: false,
    role: { hierarchy_level: 20, can_approve_final: false, can_direct_edit_main: false },
    isSubteamLead: false,
    project: { script_approver_member_id: null, visual_approver_member_id: null },
    userId: 'u-member',
  });
  assert.equal(caps.canApproveIdea, false);
  assert.equal(caps.canApproveScript, false);
  assert.equal(caps.canApproveFinal, false);
  assert.equal(caps.canDirectEditMain, false);
  assert.equal(caps.canOverridePublish, false);
  console.log('✔ Membro comum não aprova gates, não edita main direto e não faz override P7-A.');
}

// 2. Líder de subequipe aprova Ideia, Roteiro e Criação, mas NÃO Aprovação Final
{
  const caps = computeCapabilities({
    isOwner: false,
    isAdmin: false,
    role: { hierarchy_level: 50, can_approve_final: false },
    isSubteamLead: true,
    project: {},
    userId: 'u-lead',
  });
  assert.equal(caps.canApproveIdea, true);
  assert.equal(caps.canApproveScript, true);
  assert.equal(caps.canApproveCreation, true);
  assert.equal(caps.canApproveFinal, false);
  assert.equal(caps.canOverridePublish, false);
  console.log('✔ Líder de subequipe aprova sub-gates sem usurpar Aprovação Final nem Override.');
}

// 3. Aprovador designado no projeto (ex.: script_approver_member_id)
{
  const caps = computeCapabilities({
    isOwner: false,
    isAdmin: false,
    role: { hierarchy_level: 30 },
    isSubteamLead: false,
    project: { script_approver_member_id: 'u-revisor', visual_approver_member_id: null },
    userId: 'u-revisor',
  });
  assert.equal(caps.canApproveScript, true);
  assert.equal(caps.canApproveCreation, false);
  console.log('✔ Aprovador designado no projeto recebe gate específico de roteiro.');
}

// 4. Regra P7-A para vault-save / publish-authorize
function evaluateP7AGate({ phase, isOverride, overrideReason, canOverridePublish }) {
  if (phase === 'aprovado') return { allowed: true, wasOverride: false };
  if (!isOverride) return { allowed: false, status: 403 };
  if (!canOverridePublish) return { allowed: false, status: 403 };
  if (!overrideReason || overrideReason.trim().length < 5) return { allowed: false, status: 400 };
  return { allowed: true, wasOverride: true };
}

assert.equal(evaluateP7AGate({ phase: 'revisao', isOverride: false, overrideReason: '', canOverridePublish: false }).allowed, false);
assert.equal(evaluateP7AGate({ phase: 'revisao', isOverride: true, overrideReason: 'urgente', canOverridePublish: false }).allowed, false);
assert.equal(evaluateP7AGate({ phase: 'revisao', isOverride: true, overrideReason: 'ok', canOverridePublish: true }).status, 400);
assert.equal(evaluateP7AGate({ phase: 'revisao', isOverride: true, overrideReason: 'Evento ao vivo hoje', canOverridePublish: true }).wasOverride, true);
assert.equal(evaluateP7AGate({ phase: 'aprovado', isOverride: false, overrideReason: '', canOverridePublish: false }).allowed, true);
console.log('✔ Trava P7-A bloqueia publicação pré-aprovação e exige justificativa válida para override.');

console.log('\n✅ Todos os testes de hierarquia e permissões passaram!');
