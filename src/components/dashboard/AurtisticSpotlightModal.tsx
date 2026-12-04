// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { globalSearchAction } from '@/app/(dashboard)/search-actions';
import type {
  GlobalSearchCategory,
  GlobalSearchResultItem,
  WorkspaceTag,
} from '@/lib/workspace-tags';

interface SpotlightItem {
  id: string;
  label: string;
  desc: string;
  href: string;
  icon: string;
  category: string;
}

const SPOTLIGHT_ITEMS: SpotlightItem[] = [
  { id: 'tarefas', label: 'Tarefas & Agenda', desc: 'Quadro Kanban, lista e calendário semanal', href: '/', icon: 'checklist', category: 'Espaço' },
  { id: 'designer-pessoal', label: 'Designer Pessoal', desc: 'Editor visual para seus projetos e postagens', href: '/designer', icon: 'palette', category: 'Espaço' },
  { id: 'organizacoes', label: 'Organizações & Bastidores', desc: 'Ponto QR, Matriz de Horários, Metas e Equipe', href: '/labdiv', icon: 'domain', category: 'Organizações' },
  { id: 'designer', label: 'HUB Designer', desc: 'Editor visual integrado Aurtistic + HUB', href: '/labdiv?view=designer', icon: 'palette', category: 'Organizações' },
  { id: 'studio', label: 'Studio & Cofre', desc: 'Projetos, cofre local offline, galeria e IDE', href: '/studio', icon: 'folder_special', category: 'Arquivos' },
  { id: 'galeria', label: 'Galeria Timeline', desc: 'Fotos por data, EXIF e backup inteligente', href: '/galeria', icon: 'photo_library', category: 'Arquivos' },
  { id: 'resumo', label: 'Resumo Público', desc: 'Cartão de apresentação pessoal', href: '/resumo', icon: 'badge', category: 'Identidade' },
  { id: 'curriculo', label: 'Currículo & Certificados', desc: 'Formação, experiência e documentos verificados', href: '/curriculo', icon: 'school', category: 'Identidade' },
  { id: 'portfolio', label: 'Portfólio & Vitrine', desc: 'Álbuns, clipagens e mural curado', href: '/portfolio', icon: 'auto_awesome', category: 'Identidade' },
  { id: 'notificacoes', label: 'Configurar Notificações', desc: 'Lembretes de tarefas e autocuidado', href: '/configurar-notificacoes', icon: 'notifications', category: 'Ajustes' },
  { id: 'avancadas', label: 'Configurações Avançadas', desc: 'Módulos, filtros e preferências', href: '/configuracoes-avancadas', icon: 'tune', category: 'Ajustes' },
  { id: 'bug', label: 'Relatar Bug / Feedback', desc: 'Enviar erro ou sugestão para a equipe', href: '/relatar-bug', icon: 'report', category: 'Suporte' },
];

const CATEGORY_META: Record<GlobalSearchCategory, { label: string; icon: string }> = {
  task: { label: 'Tarefa', icon: 'checklist' },
  project: { label: 'Projeto', icon: 'view_kanban' },
  folder: { label: 'Pasta', icon: 'folder' },
  vault_entry: { label: 'Cofre', icon: 'folder_special' },
  notebook_entry: { label: 'Caderno', icon: 'menu_book' },
};

export function AurtisticSpotlightModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [suggestedTags, setSuggestedTags] = useState<Array<WorkspaceTag & { scopeLabel: string }>>([]);
  const [remoteResults, setRemoteResults] = useState<{
    task: GlobalSearchResultItem[];
    project: GlobalSearchResultItem[];
    folder: GlobalSearchResultItem[];
    vault_entry: GlobalSearchResultItem[];
    notebook_entry: GlobalSearchResultItem[];
  }>({ task: [], project: [], folder: [], vault_entry: [], notebook_entry: [] });

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setRemoteResults({ task: [], project: [], folder: [], vault_entry: [], notebook_entry: [] });
      return;
    }
    let cancelled = false;
    void globalSearchAction('').then((res) => {
      if (!cancelled && res.ok) {
        setSuggestedTags(res.suggestedTags || []);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setRemoteResults({ task: [], project: [], folder: [], vault_entry: [], notebook_entry: [] });
      setSearching(false);
      return;
    }

    setSearching(true);
    let cancelled = false;
    const timer = setTimeout(() => {
      void globalSearchAction(trimmed)
        .then((res) => {
          if (!cancelled && res.ok) {
            setRemoteResults(res.results);
            if (res.suggestedTags.length > 0) setSuggestedTags(res.suggestedTags);
          }
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, isOpen]);

  const filteredShortcuts = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SPOTLIGHT_ITEMS;
    if (q.startsWith('#')) return [];
    return SPOTLIGHT_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
    );
  }, [query]);

  const allRemoteItems = useMemo(
    () => [
      ...remoteResults.task,
      ...remoteResults.project,
      ...remoteResults.folder,
      ...remoteResults.vault_entry,
      ...remoteResults.notebook_entry,
    ],
    [remoteResults]
  );

  if (!isOpen) return null;

  const navigateTo = (href: string) => {
    router.push(href);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/70 backdrop-blur-sm flex items-start justify-center pt-14 sm:pt-20 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-surface border border-border-subtle rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border-subtle bg-app">
          <span className="material-symbols-outlined text-[20px] text-[var(--accent-primary)]">
            search
          </span>
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'Enter') {
                if (allRemoteItems[0]) {
                  navigateTo(allRemoteItems[0].href);
                } else if (filteredShortcuts[0]) {
                  navigateTo(filteredShortcuts[0].href);
                }
              }
            }}
            placeholder="Buscar no Aurtistic por texto ou #tag (tarefas, projetos, pastas, cofre...)"
            className="flex-1 bg-transparent text-sm text-fg placeholder:text-fg-muted focus:outline-none"
          />
          {searching && (
            <span className="text-[11px] font-mono text-fg-muted animate-pulse">buscando...</span>
          )}
          <kbd className="px-2 py-0.5 rounded bg-surface border border-border-subtle text-[10px] font-mono text-fg-muted">
            ESC
          </kbd>
        </div>

        {suggestedTags.length > 0 && (
          <div className="px-4 py-2 border-b border-border-subtle bg-surface/60 flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted mr-1">
              Tags:
            </span>
            {suggestedTags.map((tag) => (
              <button
                key={tag.id}
                type="button"
                onClick={() => setQuery(`#${tag.slug}`)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border-subtle bg-app hover:bg-surface-hover text-[11px] font-bold text-fg cursor-pointer transition-colors"
                title={`${tag.name} (${tag.scopeLabel})`}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: tag.color }} />
                <span>#{tag.name}</span>
              </button>
            ))}
          </div>
        )}

        <div className="max-h-[26rem] overflow-y-auto p-2 space-y-3">
          {query.trim().length > 0 &&
            (['task', 'project', 'folder', 'vault_entry', 'notebook_entry'] as GlobalSearchCategory[]).map((cat) => {
              const items = remoteResults[cat];
              if (items.length === 0) return null;
              const meta = CATEGORY_META[cat];
              return (
                <div key={cat} className="space-y-1">
                  <div className="px-2 pt-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-fg-muted">
                    <span className="material-symbols-outlined text-[14px]">{meta.icon}</span>
                    <span>{meta.label}</span>
                    <span className="text-fg-muted/70">({items.length})</span>
                  </div>
                  {items.map((item) => (
                    <button
                      key={`${cat}:${item.id}`}
                      type="button"
                      onClick={() => navigateTo(item.href)}
                      className="w-full flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-surface-hover text-left transition-colors cursor-pointer"
                    >
                      <div className="w-8 h-8 rounded-xl bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined text-[17px] text-[var(--accent-primary)]">
                          {meta.icon}
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs font-bold text-fg truncate">{item.title}</span>
                          {item.tags.slice(0, 3).map((t) => (
                            <span
                              key={t.id}
                              className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full border border-border-subtle bg-app text-[10px] text-fg-secondary shrink-0"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full"
                                style={{ backgroundColor: t.color }}
                              />
                              #{t.name}
                            </span>
                          ))}
                        </div>
                        <span className="text-[11px] text-fg-muted block truncate">{item.subtitle}</span>
                      </div>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded border shrink-0 ${
                          item.scopeType === 'personal'
                            ? 'bg-app border-border-subtle text-fg-muted'
                            : 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]/30 text-fg'
                        }`}
                      >
                        {item.scopeLabel}
                      </span>
                    </button>
                  ))}
                </div>
              );
            })}

          {filteredShortcuts.length > 0 && (
            <div className="space-y-1">
              {query.trim().length > 0 && (
                <div className="px-2 pt-1 text-[10px] font-bold uppercase tracking-wider text-fg-muted">
                  Atalhos Rápidos
                </div>
              )}
              {filteredShortcuts.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.href)}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-surface-hover text-left transition-colors cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-xl bg-[var(--accent-primary)]/15 border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[18px] text-[var(--accent-primary)]">
                      {item.icon}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="text-xs font-bold text-fg block truncate">{item.label}</span>
                    <span className="text-[11px] text-fg-muted block truncate">{item.desc}</span>
                  </div>
                  <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-app border border-border-subtle text-fg-muted">
                    {item.category}
                  </span>
                </button>
              ))}
            </div>
          )}

          {!searching &&
            query.trim().length > 0 &&
            allRemoteItems.length === 0 &&
            filteredShortcuts.length === 0 && (
              <p className="p-6 text-center text-xs text-fg-muted">
                Nenhum resultado encontrado para &quot;{query}&quot;.
              </p>
            )}
        </div>
      </div>
    </div>
  );
}
