// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useCallback } from 'react';
import Link from 'next/link';
import type { Organization } from '@/types/organizations';
import { OrganizationBrandProvider } from '@/components/organizacoes/OrganizationBrandProvider';
import { OrganizationHierarchyPanel } from '@/components/organizacoes/OrganizationHierarchyPanel';
import { PlatformAdminTab } from './PlatformAdminTab';
import { StudioProjectsAdminView } from './StudioProjectsAdminView';
import {
  createGlobalMethodologyDimensionAction,
  createOrgMethodologyDimensionAction,
  getAdminOrgDimensionsAction,
  getAdminPanelBootstrapAction,
  promoteDimensionToGlobalAction,
  requestGlobalPromotionAction,
  reviewGlobalDimensionDecisionAction,
  reviewOrgMethodologyDimensionAction,
  toggleGlobalMethodologyDimensionActiveAction,
  toggleOrgMethodologyDimensionActiveAction,
  type AdminMethodologyDimensionItem,
  type AdminPanelBootstrapData,
  type PlatformAdminEntry,
} from '@/app/(dashboard)/admin/actions';

interface UnifiedAdminPanelClientProps {
  initialData: AdminPanelBootstrapData;
  initialTab?: 'org' | 'platform';
}

const ORG_STATUS_LABEL: Record<string, string> = {
  pending: 'Pendente na org',
  approved: 'Aprovada na org',
  rejected: 'Rejeitada na org',
  not_applicable: 'Catálogo global',
};

const GLOBAL_STATUS_LABEL: Record<string, string> = {
  none: 'Apenas na organização',
  requested: 'Aguardando curadoria global',
  approved: 'Padrão global do Aurtistic',
  rejected: 'Recusada no catálogo global',
};

function orgStatusBadgeClass(status: string): string {
  if (status === 'approved') {
    return 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/35';
  }
  if (status === 'rejected') {
    return 'bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-500/35';
  }
  if (status === 'pending') {
    return 'bg-amber-500/15 text-amber-900 dark:text-amber-300 border-amber-500/35';
  }
  return 'bg-elevated text-fg-secondary border-border-subtle';
}

function globalStatusBadgeClass(status: string): string {
  if (status === 'approved') {
    return 'bg-accent-primary/15 text-[var(--accent-primary-text)] border-accent-primary/35';
  }
  if (status === 'requested') {
    return 'bg-amber-500/15 text-amber-900 dark:text-amber-300 border-amber-500/35';
  }
  if (status === 'rejected') {
    return 'bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-500/35';
  }
  return 'bg-elevated text-fg-secondary border-border-subtle';
}

export function UnifiedAdminPanelClient({
  initialData,
  initialTab = 'org',
}: UnifiedAdminPanelClientProps) {
  const [organizations] = useState<Organization[]>(initialData.organizations);
  const [activeOrgId, setActiveOrgId] = useState<string>(
    initialData.activeOrganizationId || initialData.organizations[0]?.id || ''
  );
  const [activeTab, setActiveTab] = useState<'org' | 'platform'>(
    initialTab === 'platform' && initialData.isGlobalAdmin
      ? 'platform'
      : initialData.organizations.length > 0
        ? 'org'
        : 'platform'
  );
  const [orgDimensions, setOrgDimensions] = useState<AdminMethodologyDimensionItem[]>(
    initialData.orgDimensions
  );
  const [globalDimensions, setGlobalDimensions] = useState<AdminMethodologyDimensionItem[]>(
    initialData.globalDimensions
  );
  const [globalQueue, setGlobalQueue] = useState<AdminMethodologyDimensionItem[]>(
    initialData.globalCurationQueue
  );
  const [platformAdmins, setPlatformAdmins] = useState<PlatformAdminEntry[]>(
    initialData.platformAdmins
  );

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Filtros e acordeão exclusivo na Aba Organização
  const [orgFilter, setOrgFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [expandedOrgDimId, setExpandedOrgDimId] = useState<string | null>(null);
  const [orgReviewNotes, setOrgReviewNotes] = useState('');
  const [showCreateOrgDim, setShowCreateOrgDim] = useState(false);
  const [newOrgLabel, setNewOrgLabel] = useState('');
  const [newOrgDescription, setNewOrgDescription] = useState('');
  const [newOrgQuestion, setNewOrgQuestion] = useState('');
  const [newOrgPlaceholder, setNewOrgPlaceholder] = useState('');

  // Filtros e acordeão exclusivo na Aba Global
  const [globalFilter, setGlobalFilter] = useState<'requested' | 'approved' | 'rejected' | 'all'>('requested');
  const [expandedGlobalItemId, setExpandedGlobalItemId] = useState<string | null>(null);
  const [globalReviewNotes, setGlobalReviewNotes] = useState('');
  const [showCreateGlobalDim, setShowCreateGlobalDim] = useState(false);
  const [newGlobalLabel, setNewGlobalLabel] = useState('');
  const [newGlobalDescription, setNewGlobalDescription] = useState('');
  const [newGlobalQuestion, setNewGlobalQuestion] = useState('');
  const [newGlobalPlaceholder, setNewGlobalPlaceholder] = useState('');
  const [newGlobalTier, setNewGlobalTier] = useState<'recommended' | 'custom' | 'essential'>('recommended');

  const activeOrg = organizations.find((o) => o.id === activeOrgId) || organizations[0] || null;

  const refreshBootstrap = useCallback(
    async (targetOrgId?: string) => {
      const next = await getAdminPanelBootstrapAction(targetOrgId || activeOrgId || undefined);
      if (next.ok) {
        setOrgDimensions(next.orgDimensions);
        setGlobalDimensions(next.globalDimensions);
        setGlobalQueue(next.globalCurationQueue);
        setPlatformAdmins(next.platformAdmins);
      }
    },
    [activeOrgId]
  );

  const handleSelectOrganization = async (nextOrgId: string) => {
    setActiveOrgId(nextOrgId);
    setExpandedOrgDimId(null);
    setBusy(true);
    const res = await getAdminOrgDimensionsAction(nextOrgId);
    setBusy(false);
    if (res.ok) {
      setOrgDimensions(res.dimensions);
    } else if (res.error) {
      setStatusMessage(res.error);
    }
  };

  const handleCreateOrgDimension = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg || !newOrgLabel.trim()) return;
    setBusy(true);
    const res = await createOrgMethodologyDimensionAction({
      organizationId: activeOrg.id,
      label: newOrgLabel.trim(),
      description: newOrgDescription.trim(),
      promptQuestion: newOrgQuestion.trim(),
      placeholder: newOrgPlaceholder.trim(),
      approveImmediately: true,
    });
    setBusy(false);
    if (!res.ok) {
      setStatusMessage(res.error || 'Falha ao criar dimensão organizacional.');
      return;
    }
    setNewOrgLabel('');
    setNewOrgDescription('');
    setNewOrgQuestion('');
    setNewOrgPlaceholder('');
    setShowCreateOrgDim(false);
    setStatusMessage('Dimensão criada e aprovada na organização.');
    await refreshBootstrap(activeOrg.id);
  };

  const handleOrgReview = async (
    dim: AdminMethodologyDimensionItem,
    decision: 'approved' | 'rejected'
  ) => {
    if (!activeOrg) return;
    setBusy(true);
    const res = await reviewOrgMethodologyDimensionAction({
      organizationId: activeOrg.id,
      dimensionId: dim.id,
      decision,
      notes: orgReviewNotes.trim() || undefined,
    });
    setBusy(false);
    if (!res.ok) {
      setStatusMessage(res.error || 'Erro ao atualizar aprovação na organização.');
      return;
    }
    setOrgReviewNotes('');
    setExpandedOrgDimId(null);
    setStatusMessage(
      decision === 'approved'
        ? `Dimensão "${dim.label}" aprovada na organização (status global preservado).`
        : `Dimensão "${dim.label}" rejeitada na organização (status global preservado).`
    );
    await refreshBootstrap(activeOrg.id);
  };

  const handleToggleGlobalRequest = async (
    dim: AdminMethodologyDimensionItem,
    cancel: boolean
  ) => {
    if (!activeOrg) return;
    setBusy(true);
    const res = await requestGlobalPromotionAction({
      organizationId: activeOrg.id,
      dimensionId: dim.id,
      cancel,
    });
    setBusy(false);
    if (!res.ok) {
      setStatusMessage(res.error || 'Não foi possível atualizar a solicitação global.');
      return;
    }
    setStatusMessage(
      cancel
        ? `Solicitação de promoção global cancelada para "${dim.label}".`
        : `Promoção global solicitada para "${dim.label}".`
    );
    await refreshBootstrap(activeOrg.id);
  };

  const handleToggleOrgDimActive = async (dim: AdminMethodologyDimensionItem) => {
    if (!activeOrg) return;
    setBusy(true);
    const res = await toggleOrgMethodologyDimensionActiveAction({
      organizationId: activeOrg.id,
      dimensionId: dim.id,
      isActive: !dim.is_active,
    });
    setBusy(false);
    if (!res.ok) {
      setStatusMessage(res.error || 'Erro ao alterar disponibilidade da dimensão.');
      return;
    }
    setStatusMessage(
      !dim.is_active
        ? `Dimensão "${dim.label}" reativada na organização.`
        : `Dimensão "${dim.label}" desativada na organização.`
    );
    await refreshBootstrap(activeOrg.id);
  };

  const handleGlobalDecision = async (
    dim: AdminMethodologyDimensionItem,
    decision: 'approved' | 'rejected'
  ) => {
    setBusy(true);
    const res = await reviewGlobalDimensionDecisionAction({
      dimensionId: dim.id,
      decision,
      notes: globalReviewNotes.trim() || undefined,
    });
    setBusy(false);
    if (!res.ok) {
      setStatusMessage(res.error || 'Falha na curadoria global.');
      return;
    }
    setGlobalReviewNotes('');
    setExpandedGlobalItemId(null);
    setStatusMessage(
      decision === 'approved'
        ? `Dimensão "${dim.label}" promovida ao padrão global do Aurtistic.`
        : `Promoção global recusada para "${dim.label}" (status local da organização mantido).`
    );
    await refreshBootstrap();
  };

  const handleCreateGlobalDimension = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGlobalLabel.trim()) return;
    setBusy(true);
    const res = await createGlobalMethodologyDimensionAction({
      label: newGlobalLabel.trim(),
      description: newGlobalDescription.trim(),
      promptQuestion: newGlobalQuestion.trim(),
      placeholder: newGlobalPlaceholder.trim(),
      tier: newGlobalTier,
    });
    setBusy(false);
    if (!res.ok) {
      setStatusMessage(res.error || 'Erro ao criar dimensão global.');
      return;
    }
    setNewGlobalLabel('');
    setNewGlobalDescription('');
    setNewGlobalQuestion('');
    setNewGlobalPlaceholder('');
    setShowCreateGlobalDim(false);
    setStatusMessage('Dimensão adicionada ao catálogo global do Aurtistic.');
    await refreshBootstrap();
  };

  const handleToggleGlobalDimActive = async (dim: AdminMethodologyDimensionItem) => {
    setBusy(true);
    const res = await toggleGlobalMethodologyDimensionActiveAction({
      dimensionId: dim.id,
      isActive: !dim.is_active,
    });
    setBusy(false);
    if (!res.ok) {
      setStatusMessage(res.error || 'Erro ao atualizar catálogo global.');
      return;
    }
    setStatusMessage(
      !dim.is_active
        ? `Dimensão global "${dim.label}" ativada.`
        : `Dimensão global "${dim.label}" desativada.`
    );
    await refreshBootstrap();
  };

  const filteredOrgDimensions = orgDimensions.filter((d) =>
    orgFilter === 'all' ? true : d.org_approval_status === orgFilter
  );

  const filteredGlobalQueue = globalQueue.filter((d) => {
    if (globalFilter === 'all') return true;
    return d.global_approval_status === globalFilter;
  });

  const pendingOrgCount = orgDimensions.filter((d) => d.org_approval_status === 'pending').length;
  const requestedGlobalCount = globalQueue.filter(
    (d) => d.global_approval_status === 'requested'
  ).length;

  return (
    <OrganizationBrandProvider
      orgSlug={activeOrg?.slug}
      neutral={activeTab === 'platform' || !activeOrg}
    >
    <div className="relative z-10 min-h-screen text-fg">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Cabeçalho: plano por padrão; card único em Show/HS */}
        <header className="backdrop-card flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border-subtle pb-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[20px] text-[var(--accent-primary-text)]">
                admin_panel_settings
              </span>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--accent-primary-text)]">
                Governança Unificada
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-fg">Painel Administrativo</h1>
            <p className="text-xs sm:text-sm text-fg-secondary">
              Gerencie hierarquia, transferência segura de subequipes e curadoria de dimensões da metodologia.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {organizations.length > 0 && activeTab === 'org' && (
              <div className="flex items-center gap-2">
                <label htmlFor="admin-org-select" className="text-xs font-semibold text-fg-secondary">
                  Organização:
                </label>
                <select
                  id="admin-org-select"
                  value={activeOrgId}
                  disabled={busy}
                  onChange={(e) => handleSelectOrganization(e.target.value)}
                  className="px-3 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-xs font-semibold text-fg"
                >
                  {organizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <Link
              href={activeOrg ? `/labdiv?org=${encodeURIComponent(activeOrg.slug)}` : '/labdiv'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border-subtle backdrop-card-inner text-xs font-bold text-fg-secondary hover:text-fg transition-colors"
            >
              <span className="material-symbols-outlined text-[16px]">arrow_back</span>
              <span>Voltar ao espaço</span>
            </Link>
          </div>
        </header>

        {/* Feedback inline (zero alert/confirm/prompt) */}
        {statusMessage && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-surface border border-border-subtle text-xs text-fg"
          >
            <span>{statusMessage}</span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-xs font-bold text-[var(--accent-primary-text)] hover:underline cursor-pointer"
            >
              Fechar
            </button>
          </div>
        )}

        {/* Abas principais */}
        <nav
          aria-label="Seções administrativas"
          className="backdrop-card backdrop-card-compact flex items-center gap-6 border-b border-border-subtle"
        >
          {organizations.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('org')}
              className={`pb-3 text-xs sm:text-sm font-bold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
                activeTab === 'org'
                  ? 'border-accent-primary text-[var(--accent-primary-text)]'
                  : 'border-transparent text-fg-secondary hover:text-fg'
              }`}
            >
              <span>Organização</span>
              {pendingOrgCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-500/15 text-amber-900 dark:text-amber-300 border border-amber-500/35">
                  {pendingOrgCount}
                </span>
              )}
            </button>
          )}

          {initialData.isGlobalAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('platform')}
              className={`pb-3 text-xs sm:text-sm font-bold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
                activeTab === 'platform'
                  ? 'border-accent-primary text-[var(--accent-primary-text)]'
                  : 'border-transparent text-fg-secondary hover:text-fg'
              }`}
            >
              <span>Global (Aurtistic)</span>
              {requestedGlobalCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-accent-primary/15 text-[var(--accent-primary-text)] border border-accent-primary/35">
                  {requestedGlobalCount}
                </span>
              )}
            </button>
          )}
        </nav>

        {/* ABA ORGANIZAÇÃO */}
        {activeTab === 'org' && activeOrg && (
          <div className="space-y-8">
            {/* Seção 1: Reuso direto de OrganizationHierarchyPanel (sem card wrapper aninhado) */}
            <section className="backdrop-card space-y-4 border-b border-border-subtle pb-8">
              <div className="space-y-1">
                <h2 className="text-base sm:text-lg font-bold text-fg">
                  Hierarquia, Titularidade &amp; Subequipes — {activeOrg.name}
                </h2>
                <p className="text-xs text-fg-secondary">
                  Cargos, permissões, sucessão de titularidade e encerramento de subequipe com transferência garantida de arquivos e tarefas.
                </p>
              </div>

              <OrganizationHierarchyPanel
                key={activeOrg.id}
                organization={activeOrg}
                onStatusMessage={(msg) => setStatusMessage(msg)}
                onSubteamTransferred={() => {
                  void refreshBootstrap(activeOrg.id);
                }}
              />
            </section>

            {/* Seção 2: Curadoria Organizacional de Dimensões */}
            <section className="backdrop-card space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-base sm:text-lg font-bold text-fg">
                    Curadoria de Dimensões da Organização
                  </h2>
                  <p className="text-xs text-fg-secondary">
                    Aprove ou rejeite dimensões sugeridas pela equipe para esta organização. A aprovação local é independente do catálogo global.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowCreateOrgDim((v) => !v)}
                  className="px-3.5 py-2 rounded-lg bg-accent-primary text-on-accent-primary text-xs font-bold hover:opacity-90 transition-opacity cursor-pointer shrink-0"
                >
                  {showCreateOrgDim ? 'Fechar formulário' : '+ Nova dimensão na organização'}
                </button>
              </div>

              {showCreateOrgDim && (
                <form
                  onSubmit={handleCreateOrgDimension}
                  className="p-4 rounded-xl backdrop-card-inner border border-border-subtle space-y-3"
                >
                  <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                    Criar dimensão metodológica para {activeOrg.name}
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-fg-secondary mb-1">
                        Nome da dimensão *
                      </label>
                      <input
                        type="text"
                        required
                        value={newOrgLabel}
                        onChange={(e) => setNewOrgLabel(e.target.value)}
                        placeholder="Ex.: Acessibilidade Sensorial"
                        className="w-full px-3 py-2 rounded-lg bg-app border border-border-subtle text-xs text-fg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-fg-secondary mb-1">
                        Pergunta orientadora
                      </label>
                      <input
                        type="text"
                        value={newOrgQuestion}
                        onChange={(e) => setNewOrgQuestion(e.target.value)}
                        placeholder="Ex.: Como garantir acessibilidade na peça?"
                        className="w-full px-3 py-2 rounded-lg bg-app border border-border-subtle text-xs text-fg"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-fg-secondary mb-1">
                        Descrição
                      </label>
                      <input
                        type="text"
                        value={newOrgDescription}
                        onChange={(e) => setNewOrgDescription(e.target.value)}
                        placeholder="Orientação breve exibida na Etapa 1"
                        className="w-full px-3 py-2 rounded-lg bg-app border border-border-subtle text-xs text-fg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-fg-secondary mb-1">
                        Exemplo (placeholder)
                      </label>
                      <input
                        type="text"
                        value={newOrgPlaceholder}
                        onChange={(e) => setNewOrgPlaceholder(e.target.value)}
                        placeholder="Ex.: Texto alternativo + alto contraste"
                        className="w-full px-3 py-2 rounded-lg bg-app border border-border-subtle text-xs text-fg"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateOrgDim(false)}
                      className="px-3 py-1.5 rounded-lg border border-border-subtle text-xs text-fg-secondary cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={busy || !newOrgLabel.trim()}
                      className="px-4 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary text-xs font-bold disabled:opacity-50 cursor-pointer"
                    >
                      Criar e aprovar na org
                    </button>
                  </div>
                </form>
              )}

              {/* Filtros */}
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: 'all', label: `Todas (${orgDimensions.length})` },
                    { id: 'pending', label: `Pendentes (${pendingOrgCount})` },
                    {
                      id: 'approved',
                      label: `Aprovadas (${orgDimensions.filter((d) => d.org_approval_status === 'approved').length})`,
                    },
                    {
                      id: 'rejected',
                      label: `Rejeitadas (${orgDimensions.filter((d) => d.org_approval_status === 'rejected').length})`,
                    },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setOrgFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                      orgFilter === f.id
                        ? 'bg-accent-primary text-on-accent-primary border-accent-primary'
                        : 'bg-surface text-fg-secondary border-border-subtle hover:text-fg'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Lista plana */}
              {filteredOrgDimensions.length === 0 ? (
                <p className="py-6 text-xs text-fg-muted border-t border-border-subtle">
                  Nenhuma dimensão encontrada para este filtro na organização.
                </p>
              ) : (
                <div className="divide-y divide-border-subtle border-t border-b border-border-subtle">
                  {filteredOrgDimensions.map((dim) => {
                    const isExpanded = expandedOrgDimId === dim.id;
                    return (
                      <div key={dim.id} className="py-4 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-fg">{dim.label}</span>
                              <span className="text-[11px] font-mono text-fg-muted">
                                {dim.dimension_key}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${orgStatusBadgeClass(dim.org_approval_status)}`}
                              >
                                {ORG_STATUS_LABEL[dim.org_approval_status] || dim.org_approval_status}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${globalStatusBadgeClass(dim.global_approval_status)}`}
                              >
                                {GLOBAL_STATUS_LABEL[dim.global_approval_status] || dim.global_approval_status}
                              </span>
                              {!dim.is_active && (
                                <span className="px-2 py-0.5 rounded-full border border-border-subtle bg-elevated text-[10px] font-semibold text-fg-muted">
                                  Inativa
                                </span>
                              )}
                            </div>

                            {dim.prompt_question && (
                              <p className="text-xs text-fg-secondary">{dim.prompt_question}</p>
                            )}
                            {dim.description && (
                              <p className="text-[11px] text-fg-muted">{dim.description}</p>
                            )}
                            <p className="text-[11px] text-fg-muted">
                              Sugerida por: <strong className="text-fg-secondary">{dim.created_by_name || 'Membro da equipe'}</strong>
                              {dim.org_reviewed_by_name && (
                                <> • Revisão org por: <strong className="text-fg-secondary">{dim.org_reviewed_by_name}</strong></>
                              )}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setExpandedOrgDimId(isExpanded ? null : dim.id);
                                setOrgReviewNotes(dim.org_review_notes || '');
                              }}
                              className="px-3 py-1.5 rounded-lg border border-border-subtle bg-surface text-xs font-semibold text-fg hover:border-accent-primary cursor-pointer"
                            >
                              {isExpanded ? 'Recolher' : 'Revisar'}
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="p-3.5 rounded-xl bg-surface border border-border-subtle space-y-3">
                            <div>
                              <label className="block text-[11px] font-semibold text-fg-secondary mb-1">
                                Parecer da organização (opcional)
                              </label>
                              <input
                                type="text"
                                value={orgReviewNotes}
                                onChange={(e) => setOrgReviewNotes(e.target.value)}
                                placeholder="Ex.: Alinhada ao guia editorial da organização"
                                className="w-full px-3 py-1.5 rounded-lg bg-app border border-border-subtle text-xs text-fg"
                              />
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleOrgReview(dim, 'approved')}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                              >
                                Aprovar na organização
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleOrgReview(dim, 'rejected')}
                                className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 text-xs font-bold disabled:opacity-50 cursor-pointer"
                              >
                                Rejeitar na organização
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleToggleOrgDimActive(dim)}
                                className="px-3 py-1.5 rounded-lg border border-border-subtle text-xs font-semibold text-fg-secondary hover:text-fg cursor-pointer"
                              >
                                {dim.is_active ? 'Desativar' : 'Ativar'}
                              </button>

                              {dim.org_approval_status === 'approved' &&
                                (dim.global_approval_status === 'none' ||
                                  dim.global_approval_status === 'rejected') && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleToggleGlobalRequest(dim, false)}
                                    className="px-3 py-1.5 rounded-lg border border-accent-primary/40 text-[var(--accent-primary-text)] hover:bg-accent-primary/10 text-xs font-bold cursor-pointer"
                                  >
                                    Solicitar padrão global
                                  </button>
                                )}

                              {dim.global_approval_status === 'requested' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleToggleGlobalRequest(dim, true)}
                                  className="px-3 py-1.5 rounded-lg border border-border-subtle text-xs font-semibold text-fg-secondary hover:text-fg cursor-pointer"
                                >
                                  Cancelar solicitação global
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Seção 3: Visualizador de Projetos do Studio (Wave C) */}
            <StudioProjectsAdminView
              organizationId={activeOrg.id}
              organizationName={activeOrg.name}
            />
          </div>
        )}

        {/* ABA GLOBAL (AURTISTIC) */}
        {activeTab === 'platform' && initialData.isGlobalAdmin && (
          <div className="space-y-8">
            {/* Seção 1: Fila de Curadoria Global */}
            <section className="backdrop-card space-y-4 border-b border-border-subtle pb-8">
              <div className="space-y-1">
                <h2 className="text-base sm:text-lg font-bold text-fg">
                  Curadoria Global de Dimensões (Plataforma Aurtistic)
                </h2>
                <p className="text-xs text-fg-secondary">
                  Promova dimensões das organizações para o padrão global do Aurtistic ou recuse a promoção mantendo o uso local intacto.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: 'requested', label: `Solicitadas (${requestedGlobalCount})` },
                    {
                      id: 'approved',
                      label: `Promovidas (${globalQueue.filter((d) => d.global_approval_status === 'approved').length})`,
                    },
                    {
                      id: 'rejected',
                      label: `Recusadas (${globalQueue.filter((d) => d.global_approval_status === 'rejected').length})`,
                    },
                    { id: 'all', label: `Todas (${globalQueue.length})` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setGlobalFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                      globalFilter === f.id
                        ? 'bg-accent-primary text-on-accent-primary border-accent-primary'
                        : 'bg-surface text-fg-secondary border-border-subtle hover:text-fg'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {filteredGlobalQueue.length === 0 ? (
                <p className="py-6 text-xs text-fg-muted border-t border-border-subtle">
                  Nenhuma dimensão organizacional nesta fila de curadoria global.
                </p>
              ) : (
                <div className="divide-y divide-border-subtle border-t border-b border-border-subtle">
                  {filteredGlobalQueue.map((item) => {
                    const isExpanded = expandedGlobalItemId === item.id;
                    return (
                      <div key={item.id} className="py-4 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-fg">{item.label}</span>
                              <span className="text-[11px] font-mono text-fg-muted">
                                {item.dimension_key}
                              </span>
                              <span className="px-2 py-0.5 rounded-full border border-border-subtle bg-elevated text-[10px] font-semibold text-fg-secondary">
                                Origem: {item.organization_name || 'Organização'}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${orgStatusBadgeClass(item.org_approval_status)}`}
                              >
                                {ORG_STATUS_LABEL[item.org_approval_status] || item.org_approval_status}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${globalStatusBadgeClass(item.global_approval_status)}`}
                              >
                                {GLOBAL_STATUS_LABEL[item.global_approval_status] || item.global_approval_status}
                              </span>
                            </div>

                            {item.prompt_question && (
                              <p className="text-xs text-fg-secondary">{item.prompt_question}</p>
                            )}
                            {item.description && (
                              <p className="text-[11px] text-fg-muted">{item.description}</p>
                            )}
                            <p className="text-[11px] text-fg-muted">
                              Autoria: <strong className="text-fg-secondary">{item.created_by_name || 'Membro da equipe'}</strong>
                              {item.global_reviewed_by_name && (
                                <> • Curadoria global: <strong className="text-fg-secondary">{item.global_reviewed_by_name}</strong></>
                              )}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setExpandedGlobalItemId(isExpanded ? null : item.id);
                              setGlobalReviewNotes(item.global_review_notes || '');
                            }}
                            className="px-3 py-1.5 rounded-lg border border-border-subtle backdrop-card-inner text-xs font-semibold text-fg hover:border-accent-primary cursor-pointer shrink-0"
                          >
                            {isExpanded ? 'Recolher' : 'Avaliar promoção'}
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="p-3.5 rounded-xl backdrop-card-inner border border-border-subtle space-y-3">
                            <div>
                              <label className="block text-[11px] font-semibold text-fg-secondary mb-1">
                                Parecer da curadoria global (opcional)
                              </label>
                              <input
                                type="text"
                                value={globalReviewNotes}
                                onChange={(e) => setGlobalReviewNotes(e.target.value)}
                                placeholder="Ex.: Dimensão transversal útil para todas as organizações"
                                className="w-full px-3 py-1.5 rounded-lg bg-app border border-border-subtle text-xs text-fg"
                              />
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleGlobalDecision(item, 'approved')}
                                className="px-3.5 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary text-xs font-bold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                              >
                                Promover para padrão global
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleGlobalDecision(item, 'rejected')}
                                className="px-3.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 text-xs font-bold disabled:opacity-50 cursor-pointer"
                              >
                                Recusar promoção global
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Seção 2: Catálogo Global do Aurtistic */}
            <section className="backdrop-card space-y-4 border-b border-border-subtle pb-8">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-base sm:text-lg font-bold text-fg">
                    Catálogo Global do Aurtistic ({globalDimensions.length})
                  </h2>
                  <p className="text-xs text-fg-secondary">
                    Dimensões oficiais disponíveis em todas as organizações na Etapa 1 do Studio.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowCreateGlobalDim((v) => !v)}
                  className="px-3.5 py-2 rounded-lg bg-accent-primary text-on-accent-primary text-xs font-bold hover:opacity-90 cursor-pointer shrink-0"
                >
                  {showCreateGlobalDim ? 'Fechar formulário' : '+ Nova dimensão global'}
                </button>
              </div>

              {showCreateGlobalDim && (
                <form
                  onSubmit={handleCreateGlobalDimension}
                  className="p-4 rounded-xl backdrop-card-inner border border-border-subtle space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-fg-secondary mb-1">
                        Nome *
                      </label>
                      <input
                        type="text"
                        required
                        value={newGlobalLabel}
                        onChange={(e) => setNewGlobalLabel(e.target.value)}
                        placeholder="Ex.: Validação Experimental"
                        className="w-full px-3 py-2 rounded-lg bg-app border border-border-subtle text-xs text-fg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-fg-secondary mb-1">
                        Categoria
                      </label>
                      <select
                        value={newGlobalTier}
                        onChange={(e) =>
                          setNewGlobalTier(e.target.value as 'recommended' | 'custom' | 'essential')
                        }
                        className="w-full px-3 py-2 rounded-lg bg-app border border-border-subtle text-xs text-fg"
                      >
                        <option value="recommended">Recomendada</option>
                        <option value="custom">Complementar</option>
                        <option value="essential">Essencial</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-fg-secondary mb-1">
                        Pergunta orientadora
                      </label>
                      <input
                        type="text"
                        value={newGlobalQuestion}
                        onChange={(e) => setNewGlobalQuestion(e.target.value)}
                        placeholder="Qual evidência sustenta a explicação?"
                        className="w-full px-3 py-2 rounded-lg bg-app border border-border-subtle text-xs text-fg"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={newGlobalDescription}
                      onChange={(e) => setNewGlobalDescription(e.target.value)}
                      placeholder="Descrição breve da dimensão"
                      className="w-full px-3 py-2 rounded-lg bg-app border border-border-subtle text-xs text-fg"
                    />
                    <input
                      type="text"
                      value={newGlobalPlaceholder}
                      onChange={(e) => setNewGlobalPlaceholder(e.target.value)}
                      placeholder="Exemplo exibido no campo de texto"
                      className="w-full px-3 py-2 rounded-lg bg-app border border-border-subtle text-xs text-fg"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateGlobalDim(false)}
                      className="px-3 py-1.5 rounded-lg border border-border-subtle text-xs text-fg-secondary cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={busy || !newGlobalLabel.trim()}
                      className="px-4 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary text-xs font-bold disabled:opacity-50 cursor-pointer"
                    >
                      Publicar dimensão global
                    </button>
                  </div>
                </form>
              )}

              {globalDimensions.length === 0 ? (
                <p className="py-4 text-xs text-fg-muted">
                  Nenhuma dimensão customizada promovida ainda para o catálogo global.
                </p>
              ) : (
                <div className="divide-y divide-border-subtle border-t border-b border-border-subtle">
                  {globalDimensions.map((gd) => (
                    <div
                      key={gd.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-fg">{gd.label}</span>
                          <span className="text-[11px] font-mono text-fg-muted">
                            {gd.dimension_key}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${globalStatusBadgeClass(gd.global_approval_status)}`}
                          >
                            {GLOBAL_STATUS_LABEL[gd.global_approval_status] || gd.global_approval_status}
                          </span>
                          {!gd.is_active && (
                            <span className="px-2 py-0.5 rounded-full border border-border-subtle bg-elevated text-[10px] text-fg-muted">
                              Inativa
                            </span>
                          )}
                        </div>
                        {gd.prompt_question && (
                          <p className="text-xs text-fg-secondary">{gd.prompt_question}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleToggleGlobalDimActive(gd)}
                          className="px-3 py-1.5 rounded-lg border border-border-subtle backdrop-card-inner text-xs font-semibold text-fg-secondary hover:text-fg cursor-pointer"
                        >
                          {gd.is_active ? 'Desativar' : 'Ativar'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Seção 3: Plataforma Admin (Métricas, Organizações, Membros e Admins Globais) */}
            <PlatformAdminTab
              platformAdmins={platformAdmins}
              onRefreshBootstrap={async () => {
                await refreshBootstrap(activeOrg?.id);
              }}
            />
          </div>
        )}
      </div>
    </div>
    </OrganizationBrandProvider>
  );
}
