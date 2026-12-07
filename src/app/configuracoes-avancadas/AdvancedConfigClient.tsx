// Este programa é um software livre (Licença AGPLv3)
'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { updateAdvancedConfig } from '@/app/(dashboard)/actions';
import { HubLinkCard } from '@/components/auth/HubLinkCard';
import { useTheme } from '@/components/theme/ThemeProvider';
import type { HubConnectionData } from '@/lib/hub-sso';

interface AdvancedConfig {
  enable_subtasks?: boolean;
  enable_multilevel_subtasks?: boolean;
  subtask_progress_mode?: 'recursive' | 'direct';
  enable_workspaces?: boolean;
  sync_curriculum_photo?: boolean;
  completion_statuses?: string[];
  
  auto_fill_dimension?: boolean;
  pre_fill_defaults?: boolean;
  default_task_values?: { status?: string, prioridade?: string, categoria?: string, prazo?: string };
  default_display_mode?: 'tarefas' | 'eventos' | 'ambos';
  default_view_mode?: 'list' | 'weekly' | 'monthly';
  start_in_daily_followup?: boolean;
  show_quick_links?: boolean;
  show_quick_filters?: boolean;

  auto_complete_parent?: boolean;
  auto_complete_subtasks?: boolean;
  inherit_parent_attributes?: boolean;
  prevent_parent_completion_if_subtasks_pending?: boolean;

  auto_expand_descriptions?: boolean;
  pin_favorites_to_top?: boolean;
  enable_badge_quick_edit?: boolean;
  show_export_buttons?: boolean;
  confirm_on_delete?: boolean;
  soft_delete_to_discarded?: boolean;
  sort_selectors_by_usage?: boolean;
}

export default function AdvancedConfigClient({ 
  initialConfig, 
  availableStatuses,
  availablePriorities,
  availableCategories,
  userEmail,
  hubConnection
}: { 
  initialConfig: AdvancedConfig, 
  availableStatuses: string[],
  availablePriorities: string[],
  availableCategories: string[],
  userEmail: string,
  hubConnection?: HubConnectionData | null
}) {
  const router = useRouter();
  const { overrideOrgTheme, setOverrideOrgTheme } = useTheme();
  const safeInitialConfig = {
    ...initialConfig,
    default_task_values: initialConfig.default_task_values || {}
  };
  const [config, setConfig] = useState<AdvancedConfig>(safeInitialConfig);
  const [isSaving, setIsSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  const hasChanges = JSON.stringify(config) !== JSON.stringify(safeInitialConfig);

  const handleToggle = (field: keyof AdvancedConfig, defaultVal = false) => {
    setConfig(prev => {
      const current = prev[field] !== undefined ? Boolean(prev[field]) : defaultVal;
      return {
        ...prev,
        [field]: !current
      };
    });
  };

  const handleDefaultValueChange = (field: 'status' | 'prioridade' | 'categoria' | 'prazo', value: string) => {
    setConfig(prev => ({
      ...prev,
      default_task_values: {
        ...(prev.default_task_values || {}),
        [field]: value
      }
    }));
  };

  const toggleCompletionStatus = (status: string) => {
    setConfig(prev => {
      const lower = status.toLowerCase();
      const current = prev.completion_statuses || [];
      const exists = current.includes(lower);
      
      return {
        ...prev,
        completion_statuses: exists 
          ? current.filter(s => s !== lower)
          : [...current, lower]
      };
    });
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await updateAdvancedConfig(config);
      setSavedSuccess(true);
      router.refresh();
      setTimeout(() => setSavedSuccess(false), 3000);
    } catch (err: any) {
      alert(`Erro ao salvar: ${err.message}`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      {hasChanges && !savedSuccess && (
        <div className="fixed top-24 right-4 md:right-8 z-50 bg-accent-primary text-on-accent-primary px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 border border-accent-primary/50 animate-pulse">
          <span className="material-symbols-outlined">save</span>
          <div className="flex flex-col">
            <span className="font-bold text-sm">Alterações não salvas</span>
            <span className="text-xs font-medium">Lembre-se de salvar!</span>
          </div>
          <button onClick={handleSave} disabled={isSaving} className="ml-2 bg-app text-accent-primary px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-surface-hover transition-colors disabled:opacity-50">
            {isSaving ? 'Salvando...' : 'Salvar'}
          </button>
        </div>
      )}
      <div className="max-w-4xl mx-auto space-y-8 pb-32">
        {/* Header */}
        <div>
          <h1 className="text-3xl font-black text-fg font-['Bukra'] tracking-tight flex items-center gap-3">
            <span className="material-symbols-outlined text-[32px] text-accent-primary">tune</span>
            Configurações Avançadas
          </h1>
          <p className="text-fg-secondary mt-2">
            Personalize módulos, desligue funcionalidades que não usa e defina regras customizadas de comportamento.
          </p>
        </div>

        <div className="max-w-2xl mx-auto space-y-6">
          {/* Card de Integração e Vínculo com HUB LabDiv */}
          <HubLinkCard hubConnection={hubConnection} userEmail={userEmail} />

          {/* Aparência & Temas */}
          <div className="bg-surface border border-border-subtle rounded-xl p-6 shadow-xl">
            <h2 className="text-lg font-bold text-fg mb-4 border-b border-border-subtle pb-2">
              Aparência & Temas
            </h2>
            <div className="flex justify-between items-start gap-4">
              <div>
                <h3 className="text-sm font-bold text-fg-secondary">Forçar tema</h3>
                <p className="text-xs text-fg-muted mt-1">
                  Quando ativado, o tema escolhido permanece ativo globalmente em toda a plataforma, ignorando trocas automáticas ao navegar por LabDiv, Show de Física ou HUB Studio.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={overrideOrgTheme}
                aria-label="Forçar tema"
                onClick={() => setOverrideOrgTheme(!overrideOrgTheme)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  overrideOrgTheme ? 'bg-accent-primary' : 'bg-surface-hover border border-border-strong'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                    overrideOrgTheme ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Lado Esquerdo: Módulos */}
          <div className="bg-surface border border-border-subtle rounded-xl p-6 shadow-xl">
            <h2 className="text-lg font-bold text-fg mb-4 border-b border-border-subtle pb-2">
              Módulos e Visualização
            </h2>
            
            <div className="space-y-6">
              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Espaços de Trabalho</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Ativa o painel de Espaços (Workspaces). Se desativado, o Aurtistic será focado em uma única visão central.
                  </p>
                </div>
                <button onClick={() => handleToggle('enable_workspaces', true)} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.enable_workspaces !== false ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.enable_workspaces ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Ordenar seletores por mais usados primeiro</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Ordena automaticamente as opções de Dimensão, Status e Prioridade pela frequência de uso nas suas tarefas.
                  </p>
                </div>
                <button onClick={() => handleToggle('sort_selectors_by_usage', true)} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.sort_selectors_by_usage !== false ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.sort_selectors_by_usage !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Preenchimento Automático da Dimensão</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Preenche automaticamente a dimensão ao criar uma nova tarefa com base na dimensão que você está filtrando.
                  </p>
                </div>
                <button onClick={() => handleToggle('auto_fill_dimension', true)} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.auto_fill_dimension !== false ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.auto_fill_dimension !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Sincronizar Foto do Currículo</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Substitui o ícone padrão de usuário pela foto principal cadastrada no seu currículo.
                  </p>
                </div>
                <button onClick={() => handleToggle('sync_curriculum_photo', true)} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.sync_curriculum_photo !== false ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.sync_curriculum_photo !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Iniciar no modo Foco Diário</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    O sistema sempre abrirá com as tarefas futuras ocultadas e o botão Foco Diário ativado.
                  </p>
                </div>
                <button onClick={() => handleToggle('start_in_daily_followup')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.start_in_daily_followup ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.start_in_daily_followup ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Exibir Atalhos Rápidos</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Desligue para ocultar o painel superior de botões de atalho.
                  </p>
                </div>
                <button onClick={() => handleToggle('show_quick_links')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.show_quick_links !== false ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.show_quick_links !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Exibir Barra de Filtros Rápidos</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Desligue para ocultar completamente a barra superior de filtros de Status, Responsável, etc.
                  </p>
                </div>
                <button onClick={() => handleToggle('show_quick_filters')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.show_quick_filters !== false ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.show_quick_filters !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Expandir Descrições por Padrão</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Exibe o texto completo de descrições longas sem precisar clicar em "Ver mais".
                  </p>
                </div>
                <button onClick={() => handleToggle('auto_expand_descriptions')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.auto_expand_descriptions ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.auto_expand_descriptions ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Fixar Tarefas Favoritas no Topo</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Mantém tarefas com estrela sempre posicionadas no topo da lista independente da ordenação.
                  </p>
                </div>
                <button onClick={() => handleToggle('pin_favorites_to_top')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.pin_favorites_to_top ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.pin_favorites_to_top ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Edição Rápida por Clique nos Badges</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Permite alterar Status, Prioridade, Categoria ou Responsável clicando diretamente nas etiquetas coloridas.
                  </p>
                </div>
                <button onClick={() => handleToggle('enable_badge_quick_edit')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.enable_badge_quick_edit !== false ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.enable_badge_quick_edit !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Exibir Opções de Exportação (CSV e Agenda)</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Exibe botões de download CSV e exportação para o Google Agenda dentro do menu de filtros.
                  </p>
                </div>
                <button onClick={() => handleToggle('show_export_buttons')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.show_export_buttons !== false ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.show_export_buttons !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Pedir Confirmação ao Excluir Tarefas</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Exibe um popup de confirmação antes de apagar qualquer tarefa permanentemente.
                  </p>
                </div>
                <button onClick={() => handleToggle('confirm_on_delete')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.confirm_on_delete !== false ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.confirm_on_delete !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex items-center justify-between p-4 bg-surface rounded-xl border border-border-subtle hover:border-accent-primary/50 transition-colors">
                <div className="pr-4">
                  <h4 className="text-fg text-sm font-semibold flex items-center gap-2">
                    <span className="material-symbols-outlined text-accent-primary text-[18px]">recycling</span>
                    Mover para Descartadas ao Excluir (Soft Delete)
                  </h4>
                  <p className="text-fg-secondary text-xs mt-1 leading-relaxed">
                    Ao pressionar Delete, a tarefa será movida para o status &quot;Descartada&quot;. Pressionar Delete em tarefas já descartadas as excluirá permanentemente.
                  </p>
                </div>
                <button onClick={() => handleToggle('soft_delete_to_discarded')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.soft_delete_to_discarded ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.soft_delete_to_discarded ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>
            </div>
          </div>

          {/* Comportamento Inicial e Limpeza de UI */}
          <div className="bg-surface border border-border-subtle rounded-xl p-6 shadow-xl">
            <h2 className="text-lg font-bold text-fg mb-4 border-b border-border-subtle pb-2">
              Comportamento Inicial e Limpeza de UI
            </h2>
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-bold text-fg-secondary mb-2">Modo de Exibição Inicial</label>
                  <select 
                    value={config.default_display_mode || 'tarefas'} 
                    onChange={(e) => setConfig(p => ({ ...p, default_display_mode: e.target.value as any }))}
                    className="w-full bg-app border border-border-subtle text-fg px-3 py-2 rounded-lg focus:border-accent-primary focus:outline-none"
                  >
                    <option value="tarefas">Tarefas</option>
                    <option value="eventos">Eventos</option>
                    <option value="ambos">Ambos</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-bold text-fg-secondary mb-2">Modo de Visão Inicial</label>
                  <select 
                    value={config.default_view_mode || 'list'} 
                    onChange={(e) => setConfig(p => ({ ...p, default_view_mode: e.target.value as any }))}
                    className="w-full bg-app border border-border-subtle text-fg px-3 py-2 rounded focus:border-accent-primary focus:outline-none"
                  >
                    <option value="list">Lista</option>
                    <option value="weekly">Semanal</option>
                    <option value="monthly">Mensal</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Preenchimento Padrão (Valores Iniciais)</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Habilita o uso de valores padrão ao criar novas tarefas. Defina-os abaixo.
                  </p>
                </div>
                <button onClick={() => handleToggle('pre_fill_defaults')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.pre_fill_defaults ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.pre_fill_defaults ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              {config.pre_fill_defaults && (
                <div className="bg-app p-4 rounded-lg border border-border-subtle grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 animate-in fade-in zoom-in duration-200">
                  <div>
                    <label className="block text-xs font-bold text-fg-muted uppercase mb-1">Status Padrão</label>
                    <select 
                      value={config.default_task_values?.status || ''} 
                      onChange={(e) => handleDefaultValueChange('status', e.target.value)}
                      className="w-full bg-surface border border-border-subtle text-fg px-3 py-2 rounded text-sm focus:border-accent-primary focus:outline-none"
                    >
                      <option value="">Nenhum</option>
                      {availableStatuses.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-fg-muted uppercase mb-1">Prioridade Padrão</label>
                    <select 
                      value={config.default_task_values?.prioridade || ''} 
                      onChange={(e) => handleDefaultValueChange('prioridade', e.target.value)}
                      className="w-full bg-surface border border-border-subtle text-fg px-3 py-2 rounded text-sm focus:border-accent-primary focus:outline-none"
                    >
                      <option value="">Nenhuma</option>
                      {availablePriorities.map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-fg-muted uppercase mb-1">Categoria Padrão</label>
                    <select 
                      value={config.default_task_values?.categoria || ''} 
                      onChange={(e) => handleDefaultValueChange('categoria', e.target.value)}
                      className="w-full bg-surface border border-border-subtle text-fg px-3 py-2 rounded text-sm focus:border-accent-primary focus:outline-none"
                    >
                      <option value="">Nenhuma</option>
                      {availableCategories.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-fg-muted uppercase mb-1">Prazo Padrão</label>
                    <select 
                      value={config.default_task_values?.prazo || ''} 
                      onChange={(e) => handleDefaultValueChange('prazo', e.target.value)}
                      className="w-full bg-surface border border-border-subtle text-fg px-3 py-2 rounded text-sm focus:border-accent-primary focus:outline-none"
                    >
                      <option value="">Nenhum (Em branco)</option>
                      <option value="amanha">Amanhã</option>
                      <option value="proxima_semana">Próxima Semana</option>
                      <option value="proximo_mes">Próximo Mês</option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Regras de Tarefas Mãe e Filhas */}
          <div className="bg-surface border border-border-subtle rounded-xl p-6 shadow-xl">
            <h2 className="text-lg font-bold text-fg mb-4 border-b border-border-subtle pb-2 flex items-center gap-2">
              <span className="material-symbols-outlined text-accent-primary">account_tree</span>
              Regras de Tarefas Mãe e Filhas (Hierarquia)
            </h2>
            <div className="space-y-6">
              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Subtarefas (Hierarquia e Setas)</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Ativa a visualização em árvore com suporte a tarefas mãe/filha. Desligar isso mostrará todas as tarefas como uma lista plana.
                  </p>
                </div>
                <button onClick={() => handleToggle('enable_subtasks')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.enable_subtasks ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.enable_subtasks ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Permitir subtarefas multinível (até 5 níveis)</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Habilita a criação de subtarefas aninhadas até 5 níveis de profundidade. Ao desativar, subtarefas existentes nos níveis 2 a 5 são preservadas; apenas bloqueia a criação de novos níveis acima de 2.
                  </p>
                </div>
                <button onClick={() => handleToggle('enable_multilevel_subtasks', true)} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.enable_multilevel_subtasks !== false ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.enable_multilevel_subtasks !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Cálculo de progresso das subtarefas</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Define se o contador de progresso da tarefa considera toda a árvore descendente ou apenas os filhos diretos.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfig(prev => ({ ...prev, subtask_progress_mode: 'recursive' }))}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                      (config.subtask_progress_mode ?? 'recursive') === 'recursive'
                        ? 'bg-accent-primary text-on-accent-primary shadow-sm border border-accent-primary'
                        : 'bg-app text-fg-muted border border-border-subtle hover:border-accent-primary/50 hover:text-fg'
                    }`}
                  >
                    Toda a árvore descendente
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfig(prev => ({ ...prev, subtask_progress_mode: 'direct' }))}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                      config.subtask_progress_mode === 'direct'
                        ? 'bg-accent-primary text-on-accent-primary shadow-sm border border-accent-primary'
                        : 'bg-app text-fg-muted border border-border-subtle hover:border-accent-primary/50 hover:text-fg'
                    }`}
                  >
                    Apenas filhos diretos
                  </button>
                </div>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Concluir Tarefa Mãe Automaticamente</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Ao concluir todas as subtarefas filhas, a tarefa mãe será concluída automaticamente.
                  </p>
                </div>
                <button onClick={() => handleToggle('auto_complete_parent')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.auto_complete_parent ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.auto_complete_parent ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Concluir Subtarefas ao Concluir a Mãe</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Ao marcar a tarefa mãe como concluída, todas as suas subtarefas filhas serão concluídas.
                  </p>
                </div>
                <button onClick={() => handleToggle('auto_complete_subtasks')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.auto_complete_subtasks ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.auto_complete_subtasks ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Subtarefas Herdam Atributos da Mãe</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Ao criar uma subtarefa, ela já virá preenchida com a mesma categoria, dimensão e prazo da tarefa mãe.
                  </p>
                </div>
                <button onClick={() => handleToggle('inherit_parent_attributes')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.inherit_parent_attributes ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.inherit_parent_attributes ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              <div className="flex justify-between items-start">
                <div className="pr-4">
                  <h3 className="text-sm font-bold text-fg-secondary">Alertar ao Concluir Mãe com Subtarefas Pendentes</h3>
                  <p className="text-xs text-fg-muted mt-1">
                    Exibe um aviso se você tentar concluir uma tarefa mãe que ainda possui subtarefas não concluídas.
                  </p>
                </div>
                <button onClick={() => handleToggle('prevent_parent_completion_if_subtasks_pending')} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${config.prevent_parent_completion_if_subtasks_pending ? 'bg-accent-primary' : 'bg-surface-hover'}`}>
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${config.prevent_parent_completion_if_subtasks_pending ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>
            </div>
          </div>

          <div className="bg-surface border border-border-subtle rounded-xl p-6 shadow-xl">
            <h2 className="text-lg font-bold text-fg mb-4 border-b border-border-subtle pb-2">
              Status Considerados "Concluídos"
            </h2>
            <p className="text-sm text-fg-secondary mb-4">
              Selecione quais status devem ser tratados pelo sistema como concluídos. (Afeta filtros, modo Foco Diário e auto-conclusão).
            </p>
            <div className="flex flex-wrap gap-2">
              {availableStatuses.map(status => {
                const isActive = config.completion_statuses?.includes(status.toLowerCase());
                return (
                  <button
                    key={status}
                    onClick={() => toggleCompletionStatus(status)}
                    className={`px-4 py-2 rounded-full text-sm font-medium transition-all
                      ${isActive 
                        ? 'bg-accent-primary text-on-accent-primary shadow-lg shadow-accent-primary/20 border border-accent-primary' 
                        : 'bg-app text-fg-muted border border-border-subtle hover:border-accent-primary/50 hover:text-fg'
                      }`}
                  >
                    {status}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-6 border-t border-border-subtle flex justify-end">
            <button 
              onClick={handleSave} 
              disabled={isSaving || !hasChanges}
              className={`px-8 py-3 rounded-lg font-bold text-sm flex items-center gap-2 transition-all shadow-xl ${
                savedSuccess 
                  ? 'bg-green-500 text-fg shadow-green-500/20' 
                  : isSaving || !hasChanges
                    ? 'bg-surface-hover text-fg-muted cursor-not-allowed'
                    : 'bg-[#FFCC00] text-[#121212] hover:bg-white shadow-[#FFCC00]/20'
              }`}
            >
              {isSaving ? (
                <>Salvando...</>
              ) : savedSuccess ? (
                <><span className="material-symbols-outlined text-[20px]">check_circle</span> Salvo com sucesso!</>
              ) : (
                <><span className="material-symbols-outlined text-[20px]">save</span> Salvar Configurações</>
              )}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
