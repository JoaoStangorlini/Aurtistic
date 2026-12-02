// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/components/organizacoes/OrganizationRequestsPanel.tsx
'use client';

import React, { useState, useEffect, useMemo, useCallback, useTransition } from 'react';
import type { Organization, OrganizationSubteam } from '@/types/organizations';
import { OrgLiveStageModerationPanel } from './OrgBastidoresModules';
import {
  getOrganizationRequestsAction,
  createOrganizationRequestAction,
  updateOrganizationRequestStatusAction,
} from '@/app/(dashboard)/organizacoes/actions';
import { createStudioProjectAction } from '@/app/(dashboard)/organizacoes/studio-projects-actions';

export type RequestItemType = 'pedido' | 'sugestao';
export type RequestPriority = 'Baixa' | 'Média' | 'Alta' | 'Urgente';
export type RequestStatus = 'Pendente' | 'Em Análise' | 'Aprovado / Atendido' | 'Arquivado';

export interface OrgDemandItem {
  id: string;
  type: RequestItemType;
  title: string;
  description: string;
  subteam_id?: string | null;
  priority: RequestPriority;
  status: RequestStatus;
  created_by_name: string;
  created_at: string;
  admin_response?: string | null;
  resolved_at?: string | null;
}

export interface OrganizationRequestsPanelProps {
  organization: Organization;
  subteams: OrganizationSubteam[];
  currentUserId?: string;
  currentUserName?: string;
  isAdmin?: boolean;
}

const STORAGE_KEY_PREFIX = 'aurtistic_org_demands_';

export function OrganizationRequestsPanel({
  organization,
  subteams,
  currentUserId,
  currentUserName = 'Membro da Equipe',
  isAdmin = false,
}: OrganizationRequestsPanelProps) {
  const storageKey = `${STORAGE_KEY_PREFIX}${organization.id}`;
  const [items, setItems] = useState<OrgDemandItem[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);

  // Filtros (M3 Chips: Ideias, Pedidos ou Converse com o Show)
  const [activeHubMode, setActiveHubMode] = useState<'all' | 'sugestao' | 'pedido' | 'converse_show'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | RequestStatus>('all');

  // Formulário de Criação
  const [demandType, setDemandType] = useState<RequestItemType>('pedido');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [subteamId, setSubteamId] = useState<string>('');
  const [priority, setPriority] = useState<RequestPriority>('Média');

  // Resposta administrativa
  const [respondingItemId, setRespondingItemId] = useState<string | null>(null);
  const [responseText, setResponseText] = useState('');
  const [responseStatus, setResponseStatus] = useState<RequestStatus>('Aprovado / Atendido');
  const [, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    startTransition(async () => {
      try {
        const res = await getOrganizationRequestsAction(organization.id);
        if (!cancelled && res.ok && Array.isArray(res.requests) && res.requests.length > 0) {
          const mapped: OrgDemandItem[] = res.requests.map((r: any) => ({
            id: r.id,
            type: 'pedido',
            title: r.title,
            description: r.description || '',
            subteam_id: r.subteam_id,
            priority: r.urgency === 'urgent' ? 'Urgente' : r.urgency === 'high' ? 'Alta' : r.urgency === 'low' ? 'Baixa' : 'Média',
            status: r.status === 'resolved' ? 'Aprovado / Atendido' : r.status === 'in_review' ? 'Em Análise' : r.status === 'closed' ? 'Arquivado' : 'Pendente',
            created_by_name: 'Membro da Equipe',
            created_at: r.created_at,
          }));
          setItems(mapped);
          setIsLoaded(true);
          return;
        }
      } catch {}

      // Fallback local caso o banco esteja offline ou vazio
      try {
        const stored = localStorage.getItem(storageKey);
        if (stored && !cancelled) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setItems(parsed);
            setIsLoaded(true);
            return;
          }
        }
      } catch {}

      if (!cancelled) {
        setItems([]);
        setIsLoaded(true);
      }
    });

    return () => { cancelled = true; };
  }, [organization.id, storageKey]);

  const saveItems = useCallback(
    (newItems: OrgDemandItem[]) => {
      setItems(newItems);
      try {
        localStorage.setItem(storageKey, JSON.stringify(newItems));
      } catch {}
    },
    [storageKey]
  );

  const handleCreateDemand = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !description.trim()) return;

    const optimisticId = `demand_tmp_${Date.now()}`;
    const newItem: OrgDemandItem = {
      id: optimisticId,
      type: demandType,
      title: title.trim(),
      description: description.trim(),
      subteam_id: subteamId || null,
      priority,
      status: 'Pendente',
      created_by_name: currentUserName,
      created_at: new Date().toISOString(),
    };

    saveItems([newItem, ...items]);
    setTitle('');
    setDescription('');
    setSubteamId('');
    setPriority('Média');
    setIsFormOpen(false);

    startTransition(async () => {
      try {
        const res = await createOrganizationRequestAction({
          organizationId: organization.id,
          title: newItem.title,
          description: newItem.description,
          subteamId: newItem.subteam_id,
          urgency: priority === 'Urgente' ? 'urgent' : priority === 'Alta' ? 'high' : priority === 'Baixa' ? 'low' : 'normal',
        });
        if (res.ok && res.request) {
          setItems((prev) =>
            prev.map((it) => (it.id === optimisticId ? { ...it, id: res.request.id } : it))
          );
        }
      } catch (err) {
        console.warn('[OrganizationRequestsPanel] Falha ao persistir demanda no banco:', err);
      }
    });
  };

  const handleSaveAdminResponse = (itemId: string) => {
    const updated = items.map((it) => {
      if (it.id === itemId) {
        return {
          ...it,
          status: responseStatus,
          admin_response: responseText.trim() || it.admin_response,
          resolved_at: responseStatus === 'Aprovado / Atendido' ? new Date().toISOString() : it.resolved_at,
        };
      }
      return it;
    });
    saveItems(updated);
    setRespondingItemId(null);
    setResponseText('');

    startTransition(async () => {
      try {
        const dbStatus = responseStatus === 'Aprovado / Atendido' ? 'resolved' : responseStatus === 'Em Análise' ? 'in_review' : responseStatus === 'Arquivado' ? 'closed' : 'open';
        await updateOrganizationRequestStatusAction({
          requestId: itemId,
          status: dbStatus,
        });
      } catch {}
    });
  };

  const filteredItems = useMemo(() => {
    return items.filter((it) => {
      if (activeHubMode === 'pedido' && it.type !== 'pedido') return false;
      if (activeHubMode === 'sugestao' && it.type !== 'sugestao') return false;
      if (statusFilter !== 'all' && it.status !== statusFilter) return false;
      return true;
    });
  }, [items, activeHubMode, statusFilter]);

  if (!isLoaded) return null;

  return (
    <div className="org-card p-4 md:p-6 bg-surface border border-border-subtle rounded-2xl shadow-lg space-y-5">
      {/* Cabeçalho Unificado */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border-subtle pb-4">
        <div className="flex items-center gap-3">
          <div
            style={{
              backgroundColor: 'color-mix(in srgb, var(--md-sys-color-tertiary) 15%, transparent)',
              borderColor: 'color-mix(in srgb, var(--md-sys-color-tertiary) 35%, transparent)',
            }}
            className="w-10 h-10 rounded-xl border flex items-center justify-center shrink-0"
          >
            <span
              style={{ color: 'var(--md-sys-color-tertiary)' }}
              className="material-symbols-outlined text-[22px]"
            >
              forum
            </span>
          </div>
          <div>
            <h3 className="text-sm font-bold text-fg uppercase tracking-wider">
              Ideias, Pedidos & Converse com o Show
            </h3>
            <p className="text-xs text-fg-muted mt-0.5">
              Compartilhe ideias, faça pedidos para a equipe e receba interações ao vivo do Converse com o Show.
            </p>
          </div>
        </div>

        {activeHubMode !== 'converse_show' && (
          <button
            type="button"
            onClick={() => setIsFormOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary,var(--on-accent-secondary))] font-black text-xs hover:brightness-110 active:scale-[0.98] transition-all shadow-sm self-start sm:self-auto cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">
              {isFormOpen ? 'close' : 'add'}
            </span>
            <span>{isFormOpen ? 'Fechar' : 'Nova Ideia / Pedido'}</span>
          </button>
        )}
      </div>

      {/* Filter Chips M3 Unificados */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setActiveHubMode('all')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer active:scale-[0.98] ${
            activeHubMode === 'all'
              ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary,var(--on-accent-primary))] shadow-sm'
              : 'bg-app border border-border-subtle text-fg-muted hover:text-fg'
          }`}
        >
          <span className="material-symbols-outlined text-[15px]">apps</span>
          <span>Tudo ({items.length})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveHubMode('sugestao');
            setDemandType('sugestao');
          }}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer active:scale-[0.98] ${
            activeHubMode === 'sugestao'
              ? 'bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary,var(--on-accent-primary))] shadow-sm'
              : 'bg-app border border-border-subtle text-fg-muted hover:text-fg'
          }`}
        >
          <span className="material-symbols-outlined text-[15px]">lightbulb</span>
          <span>Ideias & Sugestões</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveHubMode('pedido');
            setDemandType('pedido');
          }}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer active:scale-[0.98] ${
            activeHubMode === 'pedido'
              ? 'bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary,var(--on-accent-secondary))] shadow-sm'
              : 'bg-app border border-border-subtle text-fg-muted hover:text-fg'
          }`}
        >
          <span className="material-symbols-outlined text-[15px]">inventory_2</span>
          <span>Pedidos & Oficina</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveHubMode('converse_show');
            setIsFormOpen(false);
          }}
          style={
            activeHubMode === 'converse_show'
              ? { backgroundColor: 'var(--md-sys-color-tertiary)', color: '#ffffff' }
              : { borderColor: 'color-mix(in srgb, var(--md-sys-color-tertiary) 45%, transparent)' }
          }
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer active:scale-[0.98] ${
            activeHubMode === 'converse_show'
              ? 'border-transparent shadow-sm'
              : 'bg-app text-fg hover:brightness-110'
          }`}
        >
          <span className="material-symbols-outlined text-[15px]">sensors</span>
          <span>Converse com o Show (Ao Vivo)</span>
        </button>
      </div>

      {activeHubMode === 'converse_show' ? (
        <OrgLiveStageModerationPanel orgSlug={organization.slug} />
      ) : (
        <>

      {/* Formulário de Envio */}
      {isFormOpen && (
        <form
          onSubmit={handleCreateDemand}
          className="p-4 rounded-xl bg-app border border-border-subtle space-y-3 animate-in fade-in duration-150"
        >
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setDemandType('pedido')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                demandType === 'pedido'
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                  : 'bg-surface border-border-subtle text-fg-muted'
              }`}
            >
              📦 Pedido (Materiais, Acessos, Logística)
            </button>
            <button
              type="button"
              onClick={() => setDemandType('sugestao')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                demandType === 'sugestao'
                  ? 'bg-[var(--md-sys-color-primary)]/20 border-[var(--md-sys-color-primary)]/50 text-[var(--md-sys-color-primary)]'
                  : 'bg-surface border-border-subtle text-fg-muted'
              }`}
            >
              💡 Ideia / Sugestão
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2">
              <label className="text-[10px] font-bold text-fg-muted uppercase block mb-1">
                Título da Demanda *
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex: Aquisição de cabo HDMI longo, Nova dinâmica de intervalo..."
                className="w-full px-3 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold text-fg-muted uppercase block mb-1">
                Categoria Relacionada
              </label>
              <select
                value={subteamId}
                onChange={(e) => setSubteamId(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:border-amber-500 focus:outline-none"
              >
                <option value="">Geral / Toda a Organização</option>
                {subteams.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="text-[10px] font-bold text-fg-muted uppercase block mb-1">
              Descrição e Justificativa *
            </label>
            <textarea
              rows={3}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explique o que é necessário, por que faz diferença para o trabalho da equipe e para quando seria ideal..."
              className="w-full px-3 py-1.5 rounded-lg bg-surface border border-border-subtle text-xs text-fg focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold text-fg-muted uppercase">Urgência:</span>
              {(['Baixa', 'Média', 'Alta', 'Urgente'] as RequestPriority[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPriority(p)}
                  className={`px-2 py-0.5 rounded text-[11px] font-bold transition-all ${
                    priority === p
                      ? 'bg-amber-500 text-slate-950 font-black'
                      : 'bg-surface text-fg-muted hover:text-white'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="px-3 py-1.5 rounded-lg text-xs text-fg-muted hover:text-white"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg text-xs font-bold bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors shadow-sm"
              >
                Enviar Demanda
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Filtros de Status */}
      <div className="flex items-center justify-end flex-wrap gap-2 pt-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] font-bold text-fg-muted uppercase">Status:</span>
          {(['all', 'Pendente', 'Em Análise', 'Aprovado / Atendido', 'Arquivado'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                statusFilter === st
                  ? 'bg-surface text-fg border border-[var(--md-sys-color-primary)]/50 shadow-sm'
                  : 'text-fg-muted hover:text-fg'
              }`}
            >
              {st === 'all' ? 'Todos' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Lista de Demandas */}
      <div className="space-y-2.5">
        {filteredItems.length === 0 ? (
          <div className="p-4 rounded-xl bg-app border border-border-subtle text-xs text-fg-muted text-center italic">
            Nenhuma demanda encontrada com os filtros selecionados.
          </div>
        ) : (
          filteredItems.map((it) => {
            const sub = subteams.find((s) => s.id === it.subteam_id);
            const isResponding = respondingItemId === it.id;

            return (
              <div
                key={it.id}
                className="p-3.5 rounded-xl bg-app border border-border-subtle space-y-2.5 hover:border-amber-500/30 transition-colors"
              >
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider ${
                          it.type === 'pedido'
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : 'bg-teal-500/20 text-teal-300 border border-teal-500/30'
                        }`}
                      >
                        {it.type === 'pedido' ? 'Pedido' : 'Sugestão'}
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-surface border border-border-subtle text-fg-secondary">
                        {sub?.name || 'Geral'}
                      </span>
                      <span className="text-[10px] font-mono text-fg-muted">
                        Prioridade: {it.priority}
                      </span>
                    </div>
                    <h4 className="text-xs font-bold text-fg">{it.title}</h4>
                  </div>

                  <span
                    className={`text-[11px] font-bold px-2.5 py-1 rounded-lg ${
                      it.status === 'Aprovado / Atendido'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        : it.status === 'Em Análise'
                        ? 'bg-accent-primary/20 text-accent-primary border border-accent-primary/30'
                        : it.status === 'Arquivado'
                        ? 'bg-white/5 text-white/40 border border-white/10'
                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {it.status}
                  </span>
                </div>

                <p className="text-xs text-fg-secondary leading-relaxed">{it.description}</p>

                <div className="flex items-center justify-between text-[10px] text-fg-muted border-t border-border-subtle pt-2">
                  <span>Enviado por: {it.created_by_name}</span>
                  <span>{new Date(it.created_at).toLocaleDateString('pt-BR')}</span>
                </div>

                <div className="flex items-center justify-end pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await createStudioProjectAction({
                        organizationId: organization.id,
                        title: it.title,
                        projectType: it.type === 'sugestao' ? 'proposta' : 'post',
                        initialPhase: 'sugestao',
                        subteamId: it.subteam_id || null,
                        objectivesMarkdown: it.description,
                        sourceRequestId: it.id,
                      });
                      if (res.ok && res.project) {
                        window.location.href = `/labdiv?view=studio`;
                      } else {
                        alert(res.error || 'Não foi possível criar o projeto no Studio.');
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-[11px] font-bold text-amber-300 flex items-center gap-1 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[14px]">auto_awesome</span>
                    <span>Transformar em Projeto no Studio</span>
                  </button>
                </div>

                {/* Resposta do Administrador */}
                {it.admin_response && (
                  <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-200 space-y-1">
                    <span className="font-bold block text-emerald-300">Resposta da Coordenação:</span>
                    <p className="text-[11px] text-emerald-200/90">{it.admin_response}</p>
                  </div>
                )}

                {/* Ações de Gestão (Admin) */}
                {isAdmin && (
                  <div className="pt-1">
                    {isResponding ? (
                      <div className="p-3 rounded-lg bg-surface border border-border-subtle space-y-2">
                        <label className="text-[10px] font-bold text-fg-muted uppercase block">
                          Responder Demanda & Atualizar Andamento
                        </label>
                        <textarea
                          rows={2}
                          value={responseText}
                          onChange={(e) => setResponseText(e.target.value)}
                          placeholder="Digite o retorno oficial para o membro..."
                          className="w-full px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-xs text-fg focus:outline-none"
                        />
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <select
                            value={responseStatus}
                            onChange={(e) => setResponseStatus(e.target.value as RequestStatus)}
                            className="px-2 py-1 rounded bg-app border border-border-subtle text-xs text-fg focus:outline-none"
                          >
                            <option value="Em Análise">Em Análise</option>
                            <option value="Aprovado / Atendido">Aprovado / Atendido</option>
                            <option value="Arquivado">Arquivado</option>
                          </select>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setRespondingItemId(null)}
                              className="px-2.5 py-1 rounded text-xs text-fg-muted hover:text-white"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveAdminResponse(it.id)}
                              className="px-3 py-1 rounded text-xs font-bold bg-teal-500 text-slate-950 hover:bg-teal-400"
                            >
                              Salvar Resposta
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setRespondingItemId(it.id);
                          setResponseText(it.admin_response || '');
                          setResponseStatus(it.status);
                        }}
                        className="text-[11px] font-bold text-teal-300 hover:text-teal-200 flex items-center gap-1"
                      >
                        <span className="material-symbols-outlined text-[14px]">reply</span>
                        <span>{it.admin_response ? 'Editar Resposta Oficial' : 'Responder Demanda'}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
        </>
      )}
    </div>
  );
}

