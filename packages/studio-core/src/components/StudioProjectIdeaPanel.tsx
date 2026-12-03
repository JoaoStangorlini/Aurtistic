// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OrganizationMember, OrganizationSubteam } from '../types/organizations';
import type {
  ProjectVisibility,
  StudioHubChannel,
  StudioMethodologyDimensionRow,
  StudioProject,
  StudioProjectComment,
} from '../types/studio-projects';
import {
  ALL_BUILTIN_METHODOLOGY_DIMENSIONS,
  ESSENTIAL_METHODOLOGY_DIMENSIONS,
  RECOMMENDED_METHODOLOGY_DIMENSIONS,
  STANDARD_SUGGESTION_METHODOLOGY_DIMENSIONS,
  computeMethodologyCompleteness,
  createEmptyMethodologyObjective,
  parseProjectMethodology,
  serializeLegacyMethodologyFields,
  slugifyMethodologyDimensionKey,
  validateMethodologyDimensionKey,
  type HubLanguageRegister,
  type StudioMethodologyDimensionDefinition,
  type StudioMethodologyDocument,
  type StudioMethodologyObjective,
} from '../lib/methodology-schema';
import {
  HUB_CHANNELS,
  buildPedagogicalSuggestions,
  type HubChannel,
  type PedagogicalSuggestionItem,
} from '../lib/hub-methodology-kit';
import {
  deleteStudioRecoverySnapshot,
  loadStudioRecoverySnapshot,
  saveStudioRecoverySnapshot,
} from '../lib/studio-local-recovery';
import {
  useStudioHostAdapter,
  type StudioMaterialRequestSummary,
} from '../host-adapter';
import { useStudioMode } from './StudioModeContext';
import {
  StudioVaultBrowserModal,
  type VaultBrowserSelectedItem,
} from './StudioVaultBrowserModal';

export interface StudioProjectIdeaPanelProps {
  project: StudioProject;
  subteams: OrganizationSubteam[];
  members: OrganizationMember[];
  comments?: StudioProjectComment[];
  methodologyDimensions?: StudioMethodologyDimensionRow[];
  materialRequests?: StudioMaterialRequestSummary[];
  currentUserId?: string;
  orgSlug?: string;
  orgDisplayName?: string;
  onUpdated: (updated: StudioProject) => void;
  onRefresh?: () => Promise<void> | void;
}

interface IdeaRecoveryPayload {
  doc: StudioMethodologyDocument;
  hubChannel: HubChannel;
  subteamId: string;
  visibility: ProjectVisibility;
  scriptApproverId: string;
  visualApproverId: string;
}

interface ConflictBannerState {
  message: string;
  serverVersion: number;
  serverProject?: StudioProject;
}

const LANGUAGE_REGISTER_OPTIONS: Array<{ value: HubLanguageRegister; label: string }> = [
  { value: 'jovem', label: 'Jovem e direta' },
  { value: 'academica', label: 'Acadêmica' },
  { value: 'artistica', label: 'Artística e poética' },
  { value: 'nerd_geek', label: 'Nerd / Geek' },
];

const URGENCY_LABELS: Record<'low' | 'normal' | 'high' | 'urgent', string> = {
  low: 'Baixa',
  normal: 'Normal',
  high: 'Alta',
  urgent: 'Urgente',
};

const REQUEST_STATUS_LABELS: Record<string, string> = {
  open: 'Aberto',
  in_progress: 'Em produção',
  completed: 'Entregue',
  cancelled: 'Cancelado',
};

function parseProjectDoc(project: StudioProject): StudioMethodologyDocument {
  return parseProjectMethodology({
    methodology_json: project.methodology_json,
    objectives_markdown: project.objectives_markdown,
    methodology_markdown: project.methodology_markdown,
    target_audience: project.target_audience,
    summary: project.summary,
  });
}

function buildPayloadFingerprint(payload: IdeaRecoveryPayload): string {
  return JSON.stringify({
    doc: payload.doc,
    hubChannel: payload.hubChannel,
    subteamId: payload.subteamId,
    visibility: payload.visibility,
    scriptApproverId: payload.scriptApproverId,
    visualApproverId: payload.visualApproverId,
  });
}

function rowToDimensionDefinition(
  row: StudioMethodologyDimensionRow
): StudioMethodologyDimensionDefinition {
  return {
    dimensionKey: row.dimension_key,
    label: row.label,
    shortLabel: row.label,
    description: row.description || '',
    promptQuestion: row.prompt_question || row.description || `Descreva "${row.label}" para este objetivo.`,
    placeholder: row.placeholder || 'Escreva aqui os detalhes desta dimensão...',
    tier: row.tier === 'essential' || row.tier === 'recommended' ? row.tier : 'custom',
    displayOrder: row.display_order ?? 100,
  };
}

export function StudioProjectIdeaPanel({
  project,
  subteams,
  members,
  comments = [],
  methodologyDimensions = [],
  materialRequests = [],
  currentUserId,
  orgSlug,
  orgDisplayName,
  onUpdated,
  onRefresh,
}: StudioProjectIdeaPanelProps) {
  const adapter = useStudioHostAdapter();
  const { isSimple } = useStudioMode();
  const isLocked = project.phase === 'aprovado';

  // Estado principal do planejamento
  const [doc, setDoc] = useState<StudioMethodologyDocument>(() => parseProjectDoc(project));
  const [hubChannel, setHubChannel] = useState<HubChannel>(project.hub_channel || 'fluxo');
  const [subteamId, setSubteamId] = useState<string>(project.subteam_id || '');
  const [visibility, setVisibility] = useState<ProjectVisibility>(project.visibility ?? 'org');
  const [scriptApproverId, setScriptApproverId] = useState<string>(
    project.script_approver_member_id || ''
  );
  const [visualApproverId, setVisualApproverId] = useState<string>(
    project.visual_approver_member_id || ''
  );

  // Acordeão exclusivo: no máximo 1 objetivo expandido por vez
  const [expandedObjectiveId, setExpandedObjectiveId] = useState<string | null>(() => {
    const initial = parseProjectDoc(project);
    return initial.objectives[0]?.id ?? null;
  });
  const [newObjectiveTitle, setNewObjectiveTitle] = useState('');
  const [confirmRemoveObjectiveId, setConfirmRemoveObjectiveId] = useState<string | null>(null);

  // Dimensões recomendadas visíveis por objetivo (chips abrem sob demanda sem poluir a tela)
  const [openRecommendedByObj, setOpenRecommendedByObj] = useState<Record<string, string[]>>({});

  // Criação de dimensão personalizada
  const [customDimFormOpenForObj, setCustomDimFormOpenForObj] = useState<string | null>(null);
  const [customDimLabel, setCustomDimLabel] = useState('');
  const [customDimPrompt, setCustomDimPrompt] = useState('');
  const [customDimPlaceholder, setCustomDimPlaceholder] = useState('');
  const [suggestDimToOrg, setSuggestDimToOrg] = useState(false);
  const [customDimSaving, setCustomDimSaving] = useState(false);
  const [customDimNotice, setCustomDimNotice] = useState<string | null>(null);
  const [localOrgDimensions, setLocalOrgDimensions] = useState<StudioMethodologyDimensionRow[]>(
    methodologyDimensions
  );

  // Autosave 2 níveis + recovery + conflito 409
  const [syncState, setSyncState] = useState<
    'idle' | 'local_saved' | 'syncing' | 'synced' | 'conflict' | 'error'
  >('idle');
  const [lastSavedTimeLabel, setLastSavedTimeLabel] = useState<string | null>(null);
  const [syncErrorNotice, setSyncErrorNotice] = useState<string | null>(null);
  const [conflictState, setConflictState] = useState<ConflictBannerState | null>(null);
  const [recoveryCandidate, setRecoveryCandidate] = useState<{
    payload: IdeaRecoveryPayload;
    baseVersion: number | null;
    updatedAt: number;
  } | null>(null);

  // Modal do Cofre + outras fontes (Local / Drive externo)
  const [vaultModalOpen, setVaultModalOpen] = useState(false);
  const [vaultTargetObjectiveId, setVaultTargetObjectiveId] = useState<string | null>(null);
  const [vaultNotice, setVaultNotice] = useState<string | null>(null);
  const [externalSourceObjId, setExternalSourceObjId] = useState<string | null>(null);
  const [externalSourceLink, setExternalSourceLink] = useState('');
  const localResourceInputRef = useRef<HTMLInputElement | null>(null);

  // Diálogo inline de Pedir Material (V3-Q9)
  const [materialDialogOpen, setMaterialDialogOpen] = useState(false);
  const [materialObjectiveTitle, setMaterialObjectiveTitle] = useState('');
  const [materialTitle, setMaterialTitle] = useState('');
  const [materialDescription, setMaterialDescription] = useState('');
  const [materialSubteamId, setMaterialSubteamId] = useState<string>(project.subteam_id || '');
  const [materialUrgency, setMaterialUrgency] = useState<'low' | 'normal' | 'high' | 'urgent'>(
    'normal'
  );
  const [materialDueDate, setMaterialDueDate] = useState('');
  const [materialSending, setMaterialSending] = useState(false);
  const [materialNotice, setMaterialNotice] = useState<string | null>(null);
  const [localRequests, setLocalRequests] =
    useState<StudioMaterialRequestSummary[]>(materialRequests);

  // Navegação exclusiva por sub-abas (reduz empilhamento vertical e elimina múltiplas caixas)
  const [activeSubTab, setActiveSubTab] = useState<
    'objectives' | 'audience' | 'materials' | 'suggestions' | 'comments'
  >('objectives');
  const [newRefInput, setNewRefInput] = useState('');
  const [commentInput, setCommentInput] = useState('');
  const [commentSending, setCommentSending] = useState(false);
  const [commentNotice, setCommentNotice] = useState<string | null>(null);

  // Refs para evitar closures obsoletas no autosave
  const projectIdRef = useRef(project.id);
  const methodologyVersionRef = useRef<number>(
    typeof project.methodology_version === 'number' ? project.methodology_version : 1
  );
  const initialServerPayload: IdeaRecoveryPayload = useMemo(
    () => ({
      doc: parseProjectDoc(project),
      hubChannel: project.hub_channel || 'fluxo',
      subteamId: project.subteam_id || '',
      visibility: project.visibility ?? 'org',
      scriptApproverId: project.script_approver_member_id || '',
      visualApproverId: project.visual_approver_member_id || '',
    }),
    [project]
  );
  const lastSyncedFingerprintRef = useRef<string>(buildPayloadFingerprint(initialServerPayload));
  const currentPayloadRef = useRef<IdeaRecoveryPayload>({
    doc,
    hubChannel,
    subteamId,
    visibility,
    scriptApproverId,
    visualApproverId,
  });
  useEffect(() => {
    currentPayloadRef.current = {
      doc,
      hubChannel,
      subteamId,
      visibility,
      scriptApproverId,
      visualApproverId,
    };
  }, [doc, hubChannel, subteamId, visibility, scriptApproverId, visualApproverId]);

  const onUpdatedRef = useRef(onUpdated);
  useEffect(() => {
    onUpdatedRef.current = onUpdated;
  }, [onUpdated]);

  useEffect(() => {
    setLocalOrgDimensions(methodologyDimensions);
  }, [methodologyDimensions]);

  useEffect(() => {
    setLocalRequests(materialRequests);
  }, [materialRequests]);

  const effectiveSubTab: 'objectives' | 'audience' | 'materials' | 'suggestions' | 'comments' =
    isSimple && activeSubTab !== 'objectives' && activeSubTab !== 'audience'
      ? 'objectives'
      : activeSubTab;

  // Reidrata quando troca de projeto
  useEffect(() => {
    if (projectIdRef.current !== project.id) {
      projectIdRef.current = project.id;
      const parsed = parseProjectDoc(project);
      setDoc(parsed);
      setHubChannel(project.hub_channel || 'fluxo');
      setSubteamId(project.subteam_id || '');
      setScriptApproverId(project.script_approver_member_id || '');
      setVisualApproverId(project.visual_approver_member_id || '');
      setMaterialSubteamId(project.subteam_id || '');
      setExpandedObjectiveId(parsed.objectives[0]?.id ?? null);
      methodologyVersionRef.current =
        typeof project.methodology_version === 'number' ? project.methodology_version : 1;
      lastSyncedFingerprintRef.current = buildPayloadFingerprint({
        doc: parsed,
        hubChannel: project.hub_channel || 'fluxo',
        subteamId: project.subteam_id || '',
        visibility: project.visibility ?? 'org',
        scriptApproverId: project.script_approver_member_id || '',
        visualApproverId: project.visual_approver_member_id || '',
      });
      setConflictState(null);
      setRecoveryCandidate(null);
      setSyncState('idle');
    } else if (typeof project.methodology_version === 'number') {
      // Atualiza referência de versão caso outra aba/etapa tenha atualizado sem conflito local
      const currentFp = buildPayloadFingerprint(currentPayloadRef.current);
      if (currentFp === lastSyncedFingerprintRef.current) {
        methodologyVersionRef.current = project.methodology_version;
      }
    }
  }, [project]);

  // Verifica snapshot local cifrado (recovery pós-crash/reload — V3-Q14)
  useEffect(() => {
    let active = true;
    if (!currentUserId || isLocked) return;

    loadStudioRecoverySnapshot<IdeaRecoveryPayload>({
      userId: currentUserId,
      projectId: project.id,
      kind: 'methodology',
    })
      .then((snap) => {
        if (!active || !snap?.payload) return;
        const snapFp = buildPayloadFingerprint(snap.payload);
        if (snapFp !== lastSyncedFingerprintRef.current) {
          setRecoveryCandidate({
            payload: snap.payload,
            baseVersion: snap.baseVersion,
            updatedAt: snap.updatedAt,
          });
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [currentUserId, project.id, isLocked]);

  // Sync com o servidor Postgres com lock otimista (expectedMethodologyVersion -> 409)
  const syncToCloud = useCallback(
    async (opts?: { forceOverwrite?: boolean; payloadOverride?: IdeaRecoveryPayload }) => {
      if (isLocked) return;
      const payload = opts?.payloadOverride || currentPayloadRef.current;
      if (payload.visibility === 'subteam' && !payload.subteamId) return;
      const fp = buildPayloadFingerprint(payload);
      if (!opts?.forceOverwrite && fp === lastSyncedFingerprintRef.current) {
        return;
      }

      setSyncState('syncing');
      setSyncErrorNotice(null);

      const legacy = serializeLegacyMethodologyFields(payload.doc);
      const res = await adapter.projects.updateMeta({
        projectId: project.id,
        methodologyJson: payload.doc,
        expectedMethodologyVersion: opts?.forceOverwrite
          ? undefined
          : methodologyVersionRef.current,
        forceOverwrite: opts?.forceOverwrite,
        objectivesMarkdown: legacy.objectives_markdown,
        methodologyMarkdown: legacy.methodology_markdown,
        targetAudience: legacy.target_audience || null,
        summary: payload.doc.summary.trim() || null,
        hubChannel: payload.hubChannel,
        subteamId: payload.subteamId || null,
        visibility: payload.visibility,
        scriptApproverMemberId: payload.scriptApproverId || null,
        visualApproverMemberId: payload.visualApproverId || null,
      });

      if (res.ok && res.project) {
        methodologyVersionRef.current =
          typeof res.methodologyVersion === 'number'
            ? res.methodologyVersion
            : methodologyVersionRef.current + 1;
        lastSyncedFingerprintRef.current = fp;
        setConflictState(null);
        setSyncState('synced');
        setLastSavedTimeLabel(
          new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        );
        if (currentUserId) {
          void deleteStudioRecoverySnapshot({
            userId: currentUserId,
            projectId: project.id,
            kind: 'methodology',
          }).catch(() => {});
        }
        onUpdatedRef.current(res.project);
        return;
      }

      if (res.status === 409) {
        // Nunca descartar snapshot local em 409 Conflict
        setSyncState('conflict');
        setConflictState({
          message:
            res.error ||
            'Alguém salvou uma nova versão deste planejamento enquanto você editava.',
          serverVersion: res.methodologyVersion ?? methodologyVersionRef.current + 1,
          serverProject: res.serverProject,
        });
        return;
      }

      if (res.status === 423) {
        setSyncState('error');
        setSyncErrorNotice(
          isSimple
            ? 'Este material foi finalizado e protegido contra alterações.'
            : res.error || 'Projeto protegido (423).'
        );
        return;
      }

      setSyncState('error');
      setSyncErrorNotice(
        res.error || 'Não foi possível enviar agora; suas alterações continuam salvas neste aparelho.'
      );
    },
    [currentUserId, isLocked, isSimple, project.id]
  );

  // Autosave Contínuo em 2 Níveis:
  // Nível 1 (< 300ms): IndexedDB AES-GCM via studio-local-recovery.ts
  // Nível 2 (~1,8s): Postgres com expectedMethodologyVersion
  const currentFingerprint = useMemo(
    () =>
      buildPayloadFingerprint({
        doc,
        hubChannel,
        subteamId,
        visibility,
        scriptApproverId,
        visualApproverId,
      }),
    [doc, hubChannel, subteamId, visibility, scriptApproverId, visualApproverId]
  );

  useEffect(() => {
    if (isLocked) return;
    if (currentFingerprint === lastSyncedFingerprintRef.current) return;

    const localTimer = setTimeout(() => {
      if (!currentUserId) return;
      void saveStudioRecoverySnapshot({
        userId: currentUserId,
        projectId: project.id,
        kind: 'methodology',
        payload: currentPayloadRef.current,
        baseVersion: methodologyVersionRef.current,
      })
        .then(() => {
          setSyncState((prev) => (prev === 'conflict' || prev === 'syncing' ? prev : 'local_saved'));
        })
        .catch(() => {});
    }, 220);

    const cloudTimer = setTimeout(() => {
      if (conflictState) return;
      void syncToCloud();
    }, 1800);

    return () => {
      clearTimeout(localTimer);
      clearTimeout(cloudTimer);
    };
  }, [conflictState, currentFingerprint, currentUserId, isLocked, project.id, syncToCloud]);

  // Cálculos reativos via contratos de M1B
  const completeness = useMemo(() => computeMethodologyCompleteness(doc), [doc]);
  const pedagogicalSuggestions = useMemo(
    () => buildPedagogicalSuggestions(doc, [], hubChannel),
    [doc, hubChannel]
  );

  // Lista unificada de dimensões customizadas (org/plataforma + locais do projeto)
  const mergedCustomDimensions = useMemo(() => {
    const byKey = new Map<
      string,
      {
        def: StudioMethodologyDimensionDefinition;
        orgRow?: StudioMethodologyDimensionRow;
      }
    >();

    const builtinKeys = new Set(ALL_BUILTIN_METHODOLOGY_DIMENSIONS.map((d) => d.dimensionKey));

    for (const row of localOrgDimensions) {
      if (builtinKeys.has(row.dimension_key)) continue;
      if (row.org_approval_status === 'rejected') continue;
      byKey.set(row.dimension_key, {
        def: rowToDimensionDefinition(row),
        orgRow: row,
      });
    }

    for (const custom of doc.customDimensions || []) {
      if (builtinKeys.has(custom.dimensionKey)) continue;
      const existing = byKey.get(custom.dimensionKey);
      if (!existing) {
        byKey.set(custom.dimensionKey, { def: custom });
      }
    }

    return Array.from(byKey.values()).sort((a, b) => a.def.displayOrder - b.def.displayOrder);
  }, [doc.customDimensions, localOrgDimensions]);

  const activeMembers = useMemo(() => members.filter((m) => !m.is_placeholder), [members]);
  const projectComments = useMemo(
    () => comments.filter((c) => c.anchor_type === 'project'),
    [comments]
  );

  // Manipulação de objetivos e dimensões
  const handleAddObjective = () => {
    if (isLocked) return;
    const clean = newObjectiveTitle.trim();
    if (!clean) return;
    const created = createEmptyMethodologyObjective(clean);
    setDoc((prev) => ({
      ...prev,
      objectives: [...prev.objectives, created],
    }));
    setExpandedObjectiveId(created.id);
    setNewObjectiveTitle('');
  };

  const handleToggleObjective = (objId: string) => {
    setExpandedObjectiveId((curr) => (curr === objId ? null : objId));
    setConfirmRemoveObjectiveId(null);
  };

  const handleUpdateObjectiveTitle = (objId: string, title: string) => {
    if (isLocked) return;
    setDoc((prev) => ({
      ...prev,
      objectives: prev.objectives.map((o) => (o.id === objId ? { ...o, title } : o)),
    }));
  };

  const handleRemoveObjective = (objId: string) => {
    if (isLocked) return;
    setDoc((prev) => {
      const remaining = prev.objectives.filter((o) => o.id !== objId);
      setExpandedObjectiveId((curr) => (curr === objId ? remaining[0]?.id ?? null : curr));
      return { ...prev, objectives: remaining };
    });
    setConfirmRemoveObjectiveId(null);
  };

  const handleUpdateDimensionValue = (objId: string, dimensionKey: string, value: string) => {
    if (isLocked) return;
    setDoc((prev) => ({
      ...prev,
      objectives: prev.objectives.map((o) =>
        o.id === objId
          ? {
              ...o,
              dimensions: {
                ...o.dimensions,
                [dimensionKey]: value,
              },
            }
          : o
      ),
    }));
  };

  const toggleRecommendedChip = (objId: string, dimKey: string) => {
    setOpenRecommendedByObj((prev) => {
      const current = prev[objId] || [];
      const exists = current.includes(dimKey);
      return {
        ...prev,
        [objId]: exists ? current.filter((k) => k !== dimKey) : [...current, dimKey],
      };
    });
  };

  const handleCreateCustomDimension = async (targetObjId: string) => {
    if (isLocked) return;
    const cleanLabel = customDimLabel.trim();
    if (!cleanLabel) {
      setCustomDimNotice('Informe um nome para a dimensão.');
      return;
    }

    const key = slugifyMethodologyDimensionKey(cleanLabel);
    if (!validateMethodologyDimensionKey(key)) {
      setCustomDimNotice('Use letras ou números no nome da dimensão.');
      return;
    }

    const collidesBuiltin = ALL_BUILTIN_METHODOLOGY_DIMENSIONS.some((d) => d.dimensionKey === key);
    if (collidesBuiltin) {
      setCustomDimNotice('Esse nome já pertence a uma dimensão padrão.');
      return;
    }

    const newDef: StudioMethodologyDimensionDefinition = {
      dimensionKey: key,
      label: cleanLabel,
      shortLabel: cleanLabel,
      description: customDimPrompt.trim() || '',
      promptQuestion:
        customDimPrompt.trim() || `Como você trabalha "${cleanLabel}" neste objetivo?`,
      placeholder: customDimPlaceholder.trim() || 'Descreva aqui...',
      tier: 'custom',
      displayOrder: 100 + (doc.customDimensions?.length || 0),
    };

    if (suggestDimToOrg && project.organization_id) {
      setCustomDimSaving(true);
      setCustomDimNotice(null);
      const res = await adapter.methodology.suggestDimension({
        organizationId: project.organization_id,
        dimensionKey: key,
        label: cleanLabel,
        description: newDef.description,
        promptQuestion: newDef.promptQuestion,
        placeholder: newDef.placeholder,
      });
      setCustomDimSaving(false);

      if (!res.ok) {
        setCustomDimNotice(res.error || 'Não foi possível sugerir a dimensão para a organização.');
        return;
      }
      if (res.dimension) {
        setLocalOrgDimensions((prev) => [...prev, res.dimension!]);
      }
    }

    setDoc((prev) => {
      const alreadyExists = (prev.customDimensions || []).some((d) => d.dimensionKey === key);
      const updatedCustoms = alreadyExists
        ? prev.customDimensions
        : [...(prev.customDimensions || []), newDef];
      const updatedObjectives = prev.objectives.map((o) =>
        o.id === targetObjId && o.dimensions[key] === undefined
          ? { ...o, dimensions: { ...o.dimensions, [key]: '' } }
          : o
      );
      return {
        ...prev,
        customDimensions: updatedCustoms,
        objectives: updatedObjectives,
      };
    });

    setCustomDimLabel('');
    setCustomDimPrompt('');
    setCustomDimPlaceholder('');
    setSuggestDimToOrg(false);
    setCustomDimFormOpenForObj(null);
    setCustomDimNotice(
      suggestDimToOrg
        ? 'Dimensão adicionada ao projeto e enviada para aprovação da organização!'
        : 'Dimensão personalizada adicionada a este projeto.'
    );
  };

  // Recovery pós-crash / conflito 409
  const handleRestoreLocalRecovery = () => {
    if (!recoveryCandidate || isLocked) return;
    const restored = recoveryCandidate.payload;
    setDoc(restored.doc);
    setHubChannel(restored.hubChannel || 'fluxo');
    setSubteamId(restored.subteamId || '');
    setScriptApproverId(restored.scriptApproverId || '');
    setVisualApproverId(restored.visualApproverId || '');
    setExpandedObjectiveId(restored.doc.objectives[0]?.id ?? null);
    if (typeof recoveryCandidate.baseVersion === 'number') {
      methodologyVersionRef.current = recoveryCandidate.baseVersion;
    }
    setRecoveryCandidate(null);
    void syncToCloud({ payloadOverride: restored });
  };

  const handleDiscardLocalRecovery = () => {
    if (currentUserId) {
      void deleteStudioRecoverySnapshot({
        userId: currentUserId,
        projectId: project.id,
        kind: 'methodology',
      }).catch(() => {});
    }
    setRecoveryCandidate(null);
  };

  const handleConflictReloadServer = async () => {
    if (currentUserId) {
      void deleteStudioRecoverySnapshot({
        userId: currentUserId,
        projectId: project.id,
        kind: 'methodology',
      }).catch(() => {});
    }
    if (conflictState?.serverProject) {
      const srv = conflictState.serverProject;
      const parsed = parseProjectDoc(srv);
      setDoc(parsed);
      setHubChannel(srv.hub_channel || 'fluxo');
      setSubteamId(srv.subteam_id || '');
      setVisibility(srv.visibility ?? 'org');
      setScriptApproverId(srv.script_approver_member_id || '');
      setVisualApproverId(srv.visual_approver_member_id || '');
      setExpandedObjectiveId(parsed.objectives[0]?.id ?? null);
      methodologyVersionRef.current =
        typeof srv.methodology_version === 'number'
          ? srv.methodology_version
          : conflictState.serverVersion;
      lastSyncedFingerprintRef.current = buildPayloadFingerprint({
        doc: parsed,
        hubChannel: srv.hub_channel || 'fluxo',
        subteamId: srv.subteam_id || '',
        visibility: srv.visibility ?? 'org',
        scriptApproverId: srv.script_approver_member_id || '',
        visualApproverId: srv.visual_approver_member_id || '',
      });
      setConflictState(null);
      setSyncState('synced');
      onUpdatedRef.current(srv);
    } else {
      setConflictState(null);
      if (onRefresh) await onRefresh();
    }
  };

  const handleConflictForceOverwrite = async () => {
    await syncToCloud({ forceOverwrite: true });
  };

  // Integração Acessar Drive (StudioVaultBrowserModal)
  const handleOpenDriveForObjective = (objId: string) => {
    if (isLocked) return;
    setVaultTargetObjectiveId(objId);
    setVaultNotice(null);
    setVaultModalOpen(true);
  };

  const handleVaultItemSelected = (item: VaultBrowserSelectedItem) => {
    if (isLocked) return;
    const targetId = vaultTargetObjectiveId || expandedObjectiveId || doc.objectives[0]?.id;
    const line = `Drive: ${item.name} (${item.relativePath})`;
    if (targetId) {
      setDoc((prev) => ({
        ...prev,
        objectives: prev.objectives.map((o) => {
          if (o.id !== targetId) return o;
          const curr = (o.dimensions.recursos || '').trim();
          const nextVal = curr ? `${curr}\n${line}` : line;
          return {
            ...o,
            dimensions: { ...o.dimensions, recursos: nextVal },
          };
        }),
      }));
      setExpandedObjectiveId(targetId);
    } else {
      setDoc((prev) => ({
        ...prev,
        references: [...prev.references, line],
      }));
    }
    setVaultNotice(`Arquivo "${item.name}" vinculado aos recursos.`);
    setVaultModalOpen(false);
  };

  const appendResourceLineToObjective = (line: string, noticeText: string, objId?: string | null) => {
    if (isLocked) return;
    const targetId = objId || externalSourceObjId || expandedObjectiveId || doc.objectives[0]?.id;
    if (targetId) {
      setDoc((prev) => ({
        ...prev,
        objectives: prev.objectives.map((o) => {
          if (o.id !== targetId) return o;
          const curr = (o.dimensions.recursos || '').trim();
          const nextVal = curr ? `${curr}\n${line}` : line;
          return {
            ...o,
            dimensions: { ...o.dimensions, recursos: nextVal },
          };
        }),
      }));
      setExpandedObjectiveId(targetId);
    } else {
      setDoc((prev) => ({
        ...prev,
        references: [...prev.references, line],
      }));
    }
    setVaultNotice(noticeText);
    setExternalSourceObjId(null);
    setExternalSourceLink('');
  };

  const handleLocalResourcePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const sizeKb = Math.max(1, Math.round(file.size / 1024));
    appendResourceLineToObjective(
      `Local: ${file.name} (${sizeKb} KB)`,
      `Arquivo local "${file.name}" vinculado aos recursos.`
    );
  };

  const handleAttachExternalLink = (objId?: string | null) => {
    const clean = externalSourceLink.trim();
    if (!clean) return;
    appendResourceLineToObjective(
      `Drive/Link: ${clean}`,
      'Link externo (Drive/URL) vinculado aos recursos.',
      objId
    );
  };

  // Integração Pedir Material inline (RPC create_studio_material_request_and_task)
  const handleOpenMaterialDialog = (objectiveTitle?: string) => {
    if (isLocked) return;
    setMaterialObjectiveTitle(objectiveTitle || '');
    setMaterialNotice(null);
    setMaterialDialogOpen(true);
    if (!isSimple) {
      setActiveSubTab('materials');
    }
  };

  const handleSubmitMaterialRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked) return;
    const cleanTitle = materialTitle.trim();
    if (!cleanTitle) {
      setMaterialNotice('Informe qual material precisa ser preparado.');
      return;
    }

    setMaterialSending(true);
    setMaterialNotice(null);
    const contextPrefix = materialObjectiveTitle
      ? `Objetivo: ${materialObjectiveTitle}. `
      : '';
    const fullDescription = `${contextPrefix}${materialDescription.trim()}`.trim();

    if (!project.organization_id) {
      setMaterialNotice('Solicitações de material exigem um projeto vinculado a uma organização.');
      return;
    }

    const res = await adapter.methodology.createMaterialRequest({
      organizationId: project.organization_id,
      projectId: project.id,
      targetSubteamId: materialSubteamId || null,
      title: cleanTitle,
      description: fullDescription || null,
      urgency: materialUrgency,
      dueDate: materialDueDate ? new Date(`${materialDueDate}T18:00:00`).toISOString() : null,
    });
    setMaterialSending(false);

    if (!res.ok) {
      setMaterialNotice(res.error || 'Não foi possível enviar o pedido de material.');
      return;
    }

    const createdSummary: StudioMaterialRequestSummary = {
      id: res.requestId || `local-${Date.now()}`,
      title: cleanTitle,
      description: fullDescription || null,
      urgency: materialUrgency,
      status: 'open',
      subteam_id: materialSubteamId || null,
      linked_task_id: res.taskId || null,
      created_at: new Date().toISOString(),
    };
    setLocalRequests((prev) => [createdSummary, ...prev]);
    setMaterialTitle('');
    setMaterialDescription('');
    setMaterialDueDate('');
    setMaterialDialogOpen(false);
    setMaterialNotice(
      'Pedido enviado! Uma tarefa automática foi criada para a equipe selecionada.'
    );
  };

  // Aplicar sugestão pedagógica (V3-Q5)
  const handleApplySuggestion = (item: PedagogicalSuggestionItem) => {
    if (isLocked) return;
    let targetObjId = expandedObjectiveId || doc.objectives[0]?.id || null;

    if (!targetObjId) {
      const created = createEmptyMethodologyObjective(project.title || 'Objetivo principal');
      targetObjId = created.id;
      setDoc((prev) => ({
        ...prev,
        objectives: [created],
      }));
      setExpandedObjectiveId(created.id);
    } else {
      setExpandedObjectiveId(targetObjId);
    }

    if (item.dimensionKey && targetObjId) {
      setOpenRecommendedByObj((prev) => {
        const curr = prev[targetObjId!] || [];
        return curr.includes(item.dimensionKey!)
          ? prev
          : { ...prev, [targetObjId!]: [...curr, item.dimensionKey!] };
      });
    }
    if (item.blockType === 'reference') {
      setActiveSubTab('audience');
    } else if (item.blockType === 'glossary' && targetObjId) {
      setDoc((prev) => ({
        ...prev,
        objectives: prev.objectives.map((o) =>
          o.id === targetObjId && (!o.glossaryTerms || o.glossaryTerms.length === 0)
            ? { ...o, glossaryTerms: [{ term: '', definition: '' }] }
            : o
        ),
      }));
      setActiveSubTab('objectives');
    } else if (item.blockType === 'quiz' && targetObjId) {
      setDoc((prev) => ({
        ...prev,
        objectives: prev.objectives.map((o) =>
          o.id === targetObjId && !o.quizPrompt
            ? { ...o, quizPrompt: { question: '', options: ['', ''], correctAnswer: 0 } }
            : o
        ),
      }));
      setActiveSubTab('objectives');
    } else {
      setActiveSubTab('objectives');
    }
  };

  // Referências globais do planejamento
  const handleAddReference = () => {
    if (isLocked) return;
    const val = newRefInput.trim();
    if (!val) return;
    setDoc((prev) => ({
      ...prev,
      references: [...prev.references, val],
    }));
    setNewRefInput('');
  };

  const handleRemoveReference = (index: number) => {
    if (isLocked) return;
    setDoc((prev) => ({
      ...prev,
      references: prev.references.filter((_, i) => i !== index),
    }));
  };

  // Comentários contínuos na Etapa 1
  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked) return;
    const body = commentInput.trim();
    if (!body) return;
    setCommentSending(true);
    setCommentNotice(null);
    const res = await adapter.docs.comment({
      projectId: project.id,
      anchorType: 'project',
      bodyMarkdown: body,
    });
    setCommentSending(false);
    if (!res.ok) {
      setCommentNotice(res.error || 'Erro ao enviar comentário.');
      return;
    }
    setCommentInput('');
    if (onRefresh) await onRefresh();
  };

  const handleToggleCommentResolved = async (cm: StudioProjectComment) => {
    if (isLocked) return;
    const res = await adapter.docs.resolveComment(cm.id, cm.status === 'open');
    if (res.ok && onRefresh) {
      await onRefresh();
    }
  };

  const syncStatusLabel = (() => {
    if (isLocked) return 'Protegido contra edição';
    if (syncState === 'syncing') return 'Salvando...';
    if (syncState === 'conflict') return 'Conflito de edição';
    if (syncState === 'local_saved') return 'Protegido neste aparelho';
    if (syncState === 'synced' && lastSavedTimeLabel) return `Salvo às ${lastSavedTimeLabel}`;
    if (syncState === 'error') return 'Salvo localmente (tentando enviar)';
    return 'Salvamento automático ativo';
  })();

  const ideaSubTabs: Array<{
    id: 'objectives' | 'audience' | 'materials' | 'suggestions' | 'comments';
    label: string;
    badge?: number;
  }> = isSimple
    ? [
        { id: 'objectives', label: 'O que mostrar', badge: doc.objectives.length },
        { id: 'audience', label: 'Resumo & Publicação' },
      ]
    : [
        { id: 'objectives', label: '1. Objetivos', badge: doc.objectives.length },
        { id: 'audience', label: '2. Público & Equipe' },
        { id: 'materials', label: '3. Materiais', badge: localRequests.length },
        { id: 'suggestions', label: '4. Sugestões HUB', badge: pedagogicalSuggestions.length },
        { id: 'comments', label: '5. Comentários', badge: projectComments.length },
      ];

  const renderMaterialRequestForm = () => {
    if (!materialDialogOpen || isLocked) return null;
    return (
      <form
        onSubmit={handleSubmitMaterialRequest}
        className="p-3 rounded-xl border border-border-subtle bg-elevated space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <p className="font-bold text-fg">
            Pedir material para a equipe
            {materialObjectiveTitle ? ` — ${materialObjectiveTitle}` : ''}
          </p>
          <button
            type="button"
            disabled={isLocked}
            onClick={() => setMaterialDialogOpen(false)}
            className="text-fg-muted hover:text-fg cursor-pointer text-[11px]"
          >
            Fechar
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1 sm:col-span-2">
            <label htmlFor="material-req-title" className="block font-semibold text-fg-secondary">
              O que você precisa?
            </label>
            <input
              id="material-req-title"
              type="text"
              value={materialTitle}
              disabled={isLocked}
              onChange={(e) => setMaterialTitle(e.target.value)}
              placeholder="Ex.: Foto em alta resolução do experimento de prismas no escuro"
              className="w-full px-3 py-1.5 rounded-lg border border-border-subtle bg-app text-fg"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="material-req-subteam" className="block font-semibold text-fg-secondary">
              Equipe responsável
            </label>
            <select
              id="material-req-subteam"
              value={materialSubteamId}
              disabled={isLocked}
              onChange={(e) => setMaterialSubteamId(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg border border-border-subtle bg-app text-fg"
            >
              <option value="">Qualquer equipe disponível</option>
              {subteams.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label htmlFor="material-req-urgency" className="block font-semibold text-fg-secondary">
                Urgência
              </label>
              <select
                id="material-req-urgency"
                value={materialUrgency}
                disabled={isLocked}
                onChange={(e) =>
                  setMaterialUrgency(e.target.value as 'low' | 'normal' | 'high' | 'urgent')
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-border-subtle bg-app text-fg"
              >
                <option value="low">Baixa</option>
                <option value="normal">Normal</option>
                <option value="high">Alta</option>
                <option value="urgent">Urgente</option>
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="material-req-due" className="block font-semibold text-fg-secondary">
                Prazo (opcional)
              </label>
              <input
                id="material-req-due"
                type="date"
                value={materialDueDate}
                disabled={isLocked}
                onChange={(e) => setMaterialDueDate(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-border-subtle bg-app text-fg"
              />
            </div>
          </div>

          <div className="space-y-1 sm:col-span-2">
            <label htmlFor="material-req-desc" className="block font-semibold text-fg-secondary">
              Detalhes técnicos ou referências (opcional)
            </label>
            <textarea
              id="material-req-desc"
              rows={2}
              value={materialDescription}
              disabled={isLocked}
              onChange={(e) => setMaterialDescription(e.target.value)}
              placeholder="Orientação vertical/horizontal, iluminação, medidas..."
              className="w-full px-3 py-1.5 rounded-lg border border-border-subtle bg-app text-fg"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={isLocked || materialSending || !materialTitle.trim()}
            className="px-3.5 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-50"
          >
            {materialSending ? 'Enviando pedido...' : 'Enviar pedido e criar tarefa'}
          </button>
          <button
            type="button"
            disabled={isLocked}
            onClick={() => setMaterialDialogOpen(false)}
            className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg-secondary cursor-pointer"
          >
            Cancelar
          </button>
        </div>
      </form>
    );
  };

  return (
    <div className="backdrop-card p-3 sm:p-4 space-y-3.5 text-xs">
      {/* Cabeçalho compacto + barra de salvamento + métricas apenas no Modo Complexo */}
      <div className="space-y-2.5 pb-3 border-b border-border-subtle">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <h3 className="text-sm sm:text-base font-black text-fg">
              {isSimple ? 'Planejamento rápido da ideia' : 'Fase 1 — Ideia, Objetivos & Metodologia'}
            </h3>
            <p className="text-[11px] text-fg-secondary leading-snug max-w-2xl">
              {isSimple
                ? 'Escreva o que o público vai aprender e responda às 3 perguntas diretas de cada objetivo.'
                : 'Estruture objetivos, dimensões essenciais/recomendadas, pedidos entre equipes e comentários.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <span
              className={`px-2 py-1 rounded-full text-[11px] font-semibold border border-border-subtle ${
                syncState === 'conflict'
                  ? 'text-rose-600 dark:text-rose-400'
                  : syncState === 'syncing'
                    ? 'text-fg'
                    : 'text-fg-secondary'
              }`}
            >
              {syncStatusLabel}
            </span>
            {!isLocked && (
              <button
                type="button"
                disabled={isLocked || syncState === 'syncing'}
                onClick={() => void syncToCloud()}
                className="px-3 py-1 rounded-lg bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Salvar agora
              </button>
            )}
          </div>
        </div>

        {/* Contadores detalhados apenas no Modo Complexo */}
        {!isSimple && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border-subtle bg-elevated">
              <span className="font-bold text-fg">Objetivos:</span>
              <span className="text-fg-secondary font-semibold">{completeness.totalObjectives}</span>
            </div>
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border-subtle bg-elevated">
              <span className="font-bold text-fg">Essenciais:</span>
              <span
                className={`font-bold ${
                  completeness.essentialsExpectedTotal > 0 &&
                  completeness.essentialsFilledTotal === completeness.essentialsExpectedTotal
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-fg-secondary'
                }`}
              >
                {completeness.essentialsFilledTotal}/{completeness.essentialsExpectedTotal} (
                {completeness.essentialCoveragePercent}%)
              </span>
            </div>
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border-subtle bg-elevated">
              <span className="font-bold text-fg">Recomendadas (meta):</span>
              <span className="text-fg-secondary font-bold">
                {completeness.recommendedFilledUnique}/{completeness.recommendedTarget}
              </span>
            </div>
          </div>
        )}

        {/* Sub-abas exclusivas no topo do painel */}
        <div
          className="flex items-center gap-1 p-1 rounded-xl bg-elevated border border-border-subtle overflow-x-auto"
          role="tablist"
          aria-label="Subseções da Etapa 1"
        >
          {ideaSubTabs.map((tab) => {
            const selected = effectiveSubTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveSubTab(tab.id)}
                className={`shrink-0 px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer ${
                  selected
                    ? 'bg-accent-primary text-on-accent-primary shadow-xs'
                    : 'text-fg-secondary hover:text-fg hover:bg-surface-hover/50'
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.badge === 'number' && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                      selected
                        ? 'bg-black/20 text-inherit'
                        : 'bg-app border border-border-subtle text-fg-muted'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Trava completa quando phase === 'aprovado' */}
      {isLocked && (
        <div
          role="status"
          className="p-3 rounded-lg border border-emerald-500/40 bg-elevated text-emerald-700 dark:text-emerald-300 flex items-start gap-2"
        >
          <span className="material-symbols-outlined text-[18px] shrink-0">lock</span>
          <div className="space-y-0.5">
            <p className="font-bold">
              {isSimple
                ? 'Material finalizado e protegido contra alterações.'
                : 'Projeto homologado (423 Locked): todos os controles da Etapa 1 estão bloqueados.'}
            </p>
            <p className="text-[11px] text-fg-secondary">
              Reabra o projeto no seletor de etapas se precisar ajustar objetivos, recursos ou pedidos.
            </p>
          </div>
        </div>
      )}

      {/* Banner de recuperação pós-crash / reload (V3-Q14) */}
      {recoveryCandidate && !isLocked && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-sky-500/40 bg-elevated flex flex-wrap items-center justify-between gap-3"
        >
          <div className="space-y-0.5">
            <p className="font-bold text-fg">
              Encontramos alterações não enviadas salvas neste aparelho (
              {new Date(recoveryCandidate.updatedAt).toLocaleTimeString('pt-BR', {
                hour: '2-digit',
                minute: '2-digit',
              })}
              ).
            </p>
            <p className="text-[11px] text-fg-secondary">
              Deseja restaurar o rascunho protegido localmente ou continuar com a versão da nuvem?
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isLocked}
              onClick={handleRestoreLocalRecovery}
              className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-50"
            >
              Restaurar rascunho local
            </button>
            <button
              type="button"
              disabled={isLocked}
              onClick={handleDiscardLocalRecovery}
              className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg-secondary hover:text-fg font-semibold cursor-pointer disabled:opacity-50"
            >
              Descartar
            </button>
          </div>
        </div>
      )}

      {/* Barra inline de conflito 409 Conflict */}
      {conflictState && !isLocked && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-rose-500/40 bg-elevated space-y-2"
        >
          <p className="font-bold text-rose-700 dark:text-rose-300">
            {isSimple
              ? 'Outra pessoa atualizou este planejamento ao mesmo tempo.'
              : `Conflito de versão (v${conflictState.serverVersion} no servidor).`}
          </p>
          <p className="text-[11px] text-fg-secondary">
            {conflictState.message} Suas edições continuam protegidas neste aparelho até você escolher uma ação:
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isLocked}
              onClick={() => void handleConflictReloadServer()}
              className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg font-bold hover:bg-surface-hover cursor-pointer disabled:opacity-50"
            >
              Recarregar versão mais recente
            </button>
            <button
              type="button"
              disabled={isLocked}
              onClick={() => void handleConflictForceOverwrite()}
              className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-50"
            >
              Sobrescrever com minhas alterações
            </button>
          </div>
        </div>
      )}

      {syncErrorNotice && (
        <div
          role="status"
          className="p-3 rounded-lg border border-amber-500/40 bg-elevated text-amber-700 dark:text-amber-300 font-semibold"
        >
          {syncErrorNotice}
        </div>
      )}

      {/* Aviso suave Q7 (apenas Modo Complexo — não polui o Modo Simples) */}
      {!isSimple && completeness.hasSoftWarningQ7 && completeness.softWarningMessage && !isLocked && (
        <div
          role="status"
          className="p-2.5 rounded-lg border border-amber-500/35 bg-elevated text-amber-800 dark:text-amber-300 flex items-start gap-2"
        >
          <span className="material-symbols-outlined text-[16px] shrink-0">tips_and_updates</span>
          <div>
            <span className="font-bold">Dica de completude: </span>
            <span>{completeness.softWarningMessage}</span>
          </div>
        </div>
      )}

      {/* ABA 1: OBJETIVOS & ACORDEÃO EXCLUSIVO */}
      {effectiveSubTab === 'objectives' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-bold text-fg text-xs sm:text-sm">
              {isSimple
                ? `O que mostrar neste material (${doc.objectives.length})`
                : `Objetivos do conteúdo (${doc.objectives.length})`}
            </h4>
            {!isLocked && !isSimple && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => handleOpenDriveForObjective(expandedObjectiveId || '')}
                  className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg hover:bg-surface-hover font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[15px]">folder_special</span>
                  <span>Adicionar do Cofre</span>
                </button>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => {
                    const target = expandedObjectiveId || doc.objectives[0]?.id || 'global';
                    setExternalSourceObjId((prev) => (prev === target ? null : target));
                  }}
                  className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg hover:bg-surface-hover font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[15px]">add_link</span>
                  <span>Local / Drive</span>
                </button>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => handleOpenMaterialDialog()}
                  className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg hover:bg-surface-hover font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[15px]">inventory_2</span>
                  <span>Pedir Material</span>
                </button>
              </div>
            )}
          </div>

          {externalSourceObjId === 'global' && (
            <div className="p-2.5 rounded-lg border border-border-subtle bg-app space-y-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => localResourceInputRef.current?.click()}
                  className="px-2.5 py-1 rounded-lg border border-border-subtle bg-surface hover:bg-surface-hover text-fg font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[14px]">upload_file</span>
                  <span>Arquivo local</span>
                </button>
                <input
                  type="url"
                  value={externalSourceLink}
                  onChange={(e) => setExternalSourceLink(e.target.value)}
                  placeholder="Ou cole link do Google Drive / URL..."
                  className="flex-1 min-w-[180px] px-2.5 py-1 rounded-lg border border-border-subtle bg-surface text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent-primary"
                />
                <button
                  type="button"
                  disabled={!externalSourceLink.trim()}
                  onClick={() => handleAttachExternalLink(null)}
                  className="px-2.5 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-50"
                >
                  Anexar
                </button>
              </div>
            </div>
          )}

          {/* Barra para adicionar novo objetivo */}
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newObjectiveTitle}
              disabled={isLocked}
              onChange={(e) => setNewObjectiveTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddObjective();
                }
              }}
              placeholder="Ex.: Explicar de forma visual como funciona a refração da luz"
              aria-label="Novo objetivo pedagógico"
              className="flex-1 px-3 py-2 rounded-lg border border-border-subtle bg-elevated text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent-primary disabled:opacity-50"
            />
            <button
              type="button"
              disabled={isLocked || !newObjectiveTitle.trim()}
              onClick={handleAddObjective}
              className="px-3.5 py-2 rounded-lg bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
            >
              + Adicionar objetivo
            </button>
          </div>

          {vaultNotice && (
            <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              {vaultNotice}
            </p>
          )}

          {isSimple && materialNotice && (
            <div
              role="status"
              className="p-2.5 rounded-lg border border-border-subtle bg-elevated font-semibold text-fg"
            >
              {materialNotice}
            </div>
          )}

          {isSimple && renderMaterialRequestForm()}

          {doc.objectives.length === 0 ? (
            <div className="py-6 text-center space-y-1.5 border border-dashed border-border-subtle rounded-lg">
              <p className="font-bold text-fg">Nenhum objetivo adicionado ainda.</p>
              <p className="text-fg-muted max-w-md mx-auto">
                Comece escrevendo acima o que você quer que o público compreenda com este material.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border-subtle border border-border-subtle rounded-xl bg-app">
              {doc.objectives.map((obj: StudioMethodologyObjective, index: number) => {
                const isExpanded = expandedObjectiveId === obj.id;
                const objReport = completeness.perObjective.find((r) => r.objectiveId === obj.id);
                const essentialsCount = objReport?.essentialsFilled ?? 0;
                const recommendedCount = objReport?.recommendedFilled ?? 0;
                const activeRecommendedKeys = new Set<string>([
                  ...(openRecommendedByObj[obj.id] || []),
                  ...RECOMMENDED_METHODOLOGY_DIMENSIONS.filter(
                    (d) => (obj.dimensions[d.dimensionKey] || '').trim().length > 0
                  ).map((d) => d.dimensionKey),
                ]);

                if (!isExpanded) {
                  return (
                    <div
                      key={obj.id}
                      className="flex items-center justify-between gap-3 py-2.5 px-3 hover:bg-surface-hover/30 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleObjective(obj.id)}
                        className="flex-1 flex items-center gap-2 text-left min-w-0 cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[18px] text-fg-muted shrink-0">
                          chevron_right
                        </span>
                        <span className="font-bold text-fg truncate">
                          {index + 1}. {obj.title || 'Objetivo sem título'}
                        </span>
                      </button>
                      <div className="flex items-center gap-2 shrink-0 text-[11px]">
                        <span
                          className={`px-2 py-0.5 rounded-full font-semibold ${
                            essentialsCount === 3
                              ? 'text-emerald-700 dark:text-emerald-300 bg-elevated'
                              : 'text-fg-secondary bg-elevated'
                          }`}
                        >
                          {isSimple ? `${essentialsCount}/3 passos` : `${essentialsCount}/3 essenciais`}
                        </span>
                        {!isSimple && recommendedCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-elevated text-fg-secondary font-semibold">
                            +{recommendedCount} extras
                          </span>
                        )}
                      </div>
                    </div>
                  );
                }

                // Painel interno focado (zero .backdrop-card aninhado)
                return (
                  <div key={obj.id} className="backdrop-card-inner p-3.5 sm:p-4 space-y-4">
                    {/* Cabeçalho do objetivo expandido */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border-subtle">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <button
                          type="button"
                          onClick={() => handleToggleObjective(obj.id)}
                          aria-label="Recolher objetivo"
                          className="p-1 rounded-md text-fg-secondary hover:text-fg cursor-pointer shrink-0"
                        >
                          <span className="material-symbols-outlined text-[18px]">expand_more</span>
                        </button>
                        <span className="font-black text-fg shrink-0">Objetivo {index + 1}:</span>
                        <input
                          type="text"
                          value={obj.title}
                          disabled={isLocked}
                          onChange={(e) => handleUpdateObjectiveTitle(obj.id, e.target.value)}
                          aria-label={`Título do objetivo ${index + 1}`}
                          className="flex-1 min-w-0 px-2.5 py-1 rounded-lg border border-border-subtle bg-app text-fg font-bold focus:outline-none focus:border-accent-primary disabled:opacity-50"
                        />
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-semibold text-fg-secondary">
                          {isSimple ? `${essentialsCount}/3 passos` : `${essentialsCount}/3 essenciais`}
                        </span>
                        {!isLocked && (
                          confirmRemoveObjectiveId === obj.id ? (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold">
                                Remover?
                              </span>
                              <button
                                type="button"
                                disabled={isLocked}
                                onClick={() => handleRemoveObjective(obj.id)}
                                className="px-2 py-1 rounded-md bg-rose-600 text-white font-bold cursor-pointer"
                              >
                                Sim
                              </button>
                              <button
                                type="button"
                                disabled={isLocked}
                                onClick={() => setConfirmRemoveObjectiveId(null)}
                                className="px-2 py-1 rounded-md border border-border-subtle text-fg-secondary cursor-pointer"
                              >
                                Não
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isLocked}
                              onClick={() => setConfirmRemoveObjectiveId(obj.id)}
                              aria-label={`Remover objetivo ${index + 1}`}
                              className="p-1 rounded-md text-fg-muted hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer disabled:opacity-50"
                            >
                              <span className="material-symbols-outlined text-[16px]">delete</span>
                            </button>
                          )
                        )}
                      </div>
                    </div>

                    {/* Bloco A: 3 Dimensões Essenciais (como, formato, recursos) */}
                    <div className="space-y-3">
                      {!isSimple && (
                        <div className="flex items-center justify-between">
                          <h5 className="font-bold text-fg">Dimensões Essenciais (3)</h5>
                          <span className="text-[11px] text-fg-muted">
                            Preencha o essencial para guiar roteiro e produção
                          </span>
                        </div>
                      )}

                      {ESSENTIAL_METHODOLOGY_DIMENSIONS.map((dim) => {
                        const val = obj.dimensions[dim.dimensionKey] || '';
                        return (
                          <div key={dim.dimensionKey} className="space-y-1">
                            <label
                              htmlFor={`obj-${obj.id}-${dim.dimensionKey}`}
                              className="block font-bold text-fg"
                            >
                              {dim.label}
                            </label>
                            <p className="text-[11px] text-fg-secondary">{dim.promptQuestion}</p>
                            <textarea
                              id={`obj-${obj.id}-${dim.dimensionKey}`}
                              rows={2}
                              value={val}
                              disabled={isLocked}
                              onChange={(e) =>
                                handleUpdateDimensionValue(obj.id, dim.dimensionKey, e.target.value)
                              }
                              placeholder={dim.placeholder}
                              className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-app text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent-primary disabled:opacity-50"
                            />
                            {dim.dimensionKey === 'recursos' && (
                              <div className="space-y-2 pt-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isLocked}
                                    onClick={() => handleOpenDriveForObjective(obj.id)}
                                    className="px-2.5 py-1 rounded-lg border border-border-subtle bg-app text-fg hover:bg-surface-hover font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  >
                                    <span className="material-symbols-outlined text-[14px]">
                                      folder_special
                                    </span>
                                    <span>Adicionar do Cofre</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isLocked}
                                    onClick={() =>
                                      setExternalSourceObjId((prev) => (prev === obj.id ? null : obj.id))
                                    }
                                    className="px-2.5 py-1 rounded-lg border border-border-subtle bg-app text-fg hover:bg-surface-hover font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  >
                                    <span className="material-symbols-outlined text-[14px]">
                                      add_link
                                    </span>
                                    <span>Local / Drive</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isLocked}
                                    onClick={() => handleOpenMaterialDialog(obj.title)}
                                    className="px-2.5 py-1 rounded-lg border border-border-subtle bg-app text-fg hover:bg-surface-hover font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  >
                                    <span className="material-symbols-outlined text-[14px]">
                                      add_shopping_cart
                                    </span>
                                    <span>Pedir Material</span>
                                  </button>
                                </div>
                                {externalSourceObjId === obj.id && (
                                  <div className="p-2.5 rounded-lg border border-border-subtle bg-app space-y-2 text-[11px]">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => localResourceInputRef.current?.click()}
                                        className="px-2.5 py-1 rounded-lg border border-border-subtle bg-surface hover:bg-surface-hover text-fg font-semibold flex items-center gap-1 cursor-pointer"
                                      >
                                        <span className="material-symbols-outlined text-[14px]">
                                          upload_file
                                        </span>
                                        <span>Arquivo local</span>
                                      </button>
                                      <input
                                        type="url"
                                        value={externalSourceLink}
                                        onChange={(e) => setExternalSourceLink(e.target.value)}
                                        placeholder="Ou cole link do Google Drive / URL..."
                                        className="flex-1 min-w-[180px] px-2.5 py-1 rounded-lg border border-border-subtle bg-surface text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent-primary"
                                      />
                                      <button
                                        type="button"
                                        disabled={!externalSourceLink.trim()}
                                        onClick={() => handleAttachExternalLink(obj.id)}
                                        className="px-2.5 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-50"
                                      >
                                        Anexar
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Bloco B & C (exclusivos do Modo Complexo: 6 Recomendadas + Personalizadas) */}
                    {!isSimple && (
                      <>
                        <div className="border-t border-border-subtle pt-3 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-fg">
                              Dimensões Recomendadas ({recommendedCount}/6)
                            </span>
                            <span className="text-[11px] text-fg-muted">
                              Ative apenas os ângulos que enriquecem este conteúdo
                            </span>
                          </div>

                          <div className="flex flex-wrap gap-1.5">
                            {STANDARD_SUGGESTION_METHODOLOGY_DIMENSIONS.map((dim) => {
                              const isOpen = activeRecommendedKeys.has(dim.dimensionKey);
                              const hasText =
                                (obj.dimensions[dim.dimensionKey] || '').trim().length > 0;
                              return (
                                <button
                                  key={dim.dimensionKey}
                                  type="button"
                                  disabled={isLocked && !isOpen}
                                  onClick={() => toggleRecommendedChip(obj.id, dim.dimensionKey)}
                                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer disabled:opacity-50 ${
                                    hasText
                                      ? 'border-emerald-500/50 bg-app text-emerald-700 dark:text-emerald-300'
                                      : isOpen
                                        ? 'border-accent-primary bg-app text-fg'
                                        : 'border-border-subtle bg-app text-fg-secondary hover:text-fg'
                                  }`}
                                >
                                  {hasText ? '✓ ' : isOpen ? '− ' : '+ '}
                                  {dim.shortLabel}
                                </button>
                              );
                            })}
                          </div>

                          {STANDARD_SUGGESTION_METHODOLOGY_DIMENSIONS.filter((dim) =>
                            activeRecommendedKeys.has(dim.dimensionKey)
                          ).map((dim) => (
                            <div key={dim.dimensionKey} className="space-y-1 pt-1">
                              <label
                                htmlFor={`obj-${obj.id}-${dim.dimensionKey}`}
                                className="block font-bold text-fg"
                              >
                                {dim.label}
                              </label>
                              <p className="text-[11px] text-fg-secondary">{dim.promptQuestion}</p>
                              <textarea
                                id={`obj-${obj.id}-${dim.dimensionKey}`}
                                rows={2}
                                value={obj.dimensions[dim.dimensionKey] || ''}
                                disabled={isLocked}
                                onChange={(e) =>
                                  handleUpdateDimensionValue(
                                    obj.id,
                                    dim.dimensionKey,
                                    e.target.value
                                  )
                                }
                                placeholder={dim.placeholder}
                                className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-app text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent-primary disabled:opacity-50"
                              />
                            </div>
                          ))}
                        </div>

                        <div className="border-t border-border-subtle pt-3 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-fg">Dimensões personalizadas</span>
                            {!isLocked && (
                              <button
                                type="button"
                                disabled={isLocked}
                                onClick={() =>
                                  setCustomDimFormOpenForObj((curr) =>
                                    curr === obj.id ? null : obj.id
                                  )
                                }
                                className="px-2.5 py-1 rounded-lg border border-border-subtle bg-app text-fg hover:bg-surface-hover font-semibold cursor-pointer disabled:opacity-50"
                              >
                                {customDimFormOpenForObj === obj.id
                                  ? 'Fechar formulário'
                                  : '+ Nova dimensão personalizada'}
                              </button>
                            )}
                          </div>

                          {mergedCustomDimensions.map(({ def, orgRow }) => (
                            <div key={def.dimensionKey} className="space-y-1">
                              <div className="flex items-center gap-2">
                                <label
                                  htmlFor={`obj-${obj.id}-custom-${def.dimensionKey}`}
                                  className="font-bold text-fg"
                                >
                                  {def.label}
                                </label>
                                <span className="text-[10px] px-2 py-0.5 rounded-full border border-border-subtle bg-app text-fg-secondary">
                                  {orgRow
                                    ? orgRow.org_approval_status === 'approved'
                                      ? 'Da organização'
                                      : 'Sugerida (em análise)'
                                    : 'Só neste projeto'}
                                </span>
                              </div>
                              {def.promptQuestion && (
                                <p className="text-[11px] text-fg-secondary">
                                  {def.promptQuestion}
                                </p>
                              )}
                              <textarea
                                id={`obj-${obj.id}-custom-${def.dimensionKey}`}
                                rows={2}
                                value={obj.dimensions[def.dimensionKey] || ''}
                                disabled={isLocked}
                                onChange={(e) =>
                                  handleUpdateDimensionValue(
                                    obj.id,
                                    def.dimensionKey,
                                    e.target.value
                                  )
                                }
                                placeholder={def.placeholder}
                                className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-app text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent-primary disabled:opacity-50"
                              />
                            </div>
                          ))}

                          {customDimNotice && (
                            <p className="text-[11px] font-semibold text-fg-secondary">
                              {customDimNotice}
                            </p>
                          )}

                          {customDimFormOpenForObj === obj.id && !isLocked && (
                            <div className="p-3 rounded-lg border border-border-subtle bg-app space-y-2.5">
                              <p className="font-bold text-fg">Criar nova dimensão</p>
                              <input
                                type="text"
                                value={customDimLabel}
                                disabled={isLocked}
                                onChange={(e) => setCustomDimLabel(e.target.value)}
                                placeholder="Nome (ex.: Acessibilidade em Libras / Audiodescrição)"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-border-subtle bg-elevated text-fg placeholder:text-fg-muted"
                              />
                              <input
                                type="text"
                                value={customDimPrompt}
                                disabled={isLocked}
                                onChange={(e) => setCustomDimPrompt(e.target.value)}
                                placeholder="Pergunta guia (opcional)"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-border-subtle bg-elevated text-fg placeholder:text-fg-muted"
                              />
                              <input
                                type="text"
                                value={customDimPlaceholder}
                                disabled={isLocked}
                                onChange={(e) => setCustomDimPlaceholder(e.target.value)}
                                placeholder="Exemplo para ajudar quem preenche (opcional)"
                                className="w-full px-2.5 py-1.5 rounded-lg border border-border-subtle bg-elevated text-fg placeholder:text-fg-muted"
                              />
                              <label className="flex items-center gap-2 text-[11px] text-fg-secondary cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={suggestDimToOrg}
                                  disabled={isLocked}
                                  onChange={(e) => setSuggestDimToOrg(e.target.checked)}
                                />
                                <span>
                                  Sugerir para a organização (fica disponível para revisão dos administradores)
                                </span>
                              </label>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isLocked || customDimSaving || !customDimLabel.trim()}
                                  onClick={() => void handleCreateCustomDimension(obj.id)}
                                  className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-50"
                                >
                                  {customDimSaving ? 'Salvando...' : 'Adicionar dimensão'}
                                </button>
                                <button
                                  type="button"
                                  disabled={isLocked}
                                  onClick={() => setCustomDimFormOpenForObj(null)}
                                  className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg-secondary cursor-pointer"
                                >
                                  Cancelar
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    {/* Bloco D opcional: Glossário e Quiz */}
                    {((obj.glossaryTerms && obj.glossaryTerms.length > 0) || obj.quizPrompt) && (
                      <div className="border-t border-border-subtle pt-3 space-y-3">
                        {obj.glossaryTerms && obj.glossaryTerms.length > 0 && (
                          <div className="space-y-2">
                            <span className="font-bold text-fg block">
                              Glossário do objetivo ({obj.glossaryTerms.length})
                            </span>
                            {obj.glossaryTerms.map((termItem, tIdx) => (
                              <div key={tIdx} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                <input
                                  type="text"
                                  value={termItem.term}
                                  disabled={isLocked}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setDoc((prev) => ({
                                      ...prev,
                                      objectives: prev.objectives.map((o) =>
                                        o.id === obj.id
                                          ? {
                                              ...o,
                                              glossaryTerms: (o.glossaryTerms || []).map((g, gi) =>
                                                gi === tIdx ? { ...g, term: val } : g
                                              ),
                                            }
                                          : o
                                      ),
                                    }));
                                  }}
                                  placeholder="Termo científico"
                                  className="px-2.5 py-1.5 rounded-lg border border-border-subtle bg-app text-fg"
                                />
                                <input
                                  type="text"
                                  value={termItem.definition}
                                  disabled={isLocked}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setDoc((prev) => ({
                                      ...prev,
                                      objectives: prev.objectives.map((o) =>
                                        o.id === obj.id
                                          ? {
                                              ...o,
                                              glossaryTerms: (o.glossaryTerms || []).map((g, gi) =>
                                                gi === tIdx ? { ...g, definition: val } : g
                                              ),
                                            }
                                          : o
                                      ),
                                    }));
                                  }}
                                  placeholder="Explicação simples"
                                  className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-border-subtle bg-app text-fg"
                                />
                              </div>
                            ))}
                          </div>
                        )}

                        {obj.quizPrompt && (
                          <div className="space-y-2">
                            <span className="font-bold text-fg block">Pergunta rápida (Quiz)</span>
                            <input
                              type="text"
                              value={obj.quizPrompt.question}
                              disabled={isLocked}
                              onChange={(e) => {
                                const q = e.target.value;
                                setDoc((prev) => ({
                                  ...prev,
                                  objectives: prev.objectives.map((o) =>
                                    o.id === obj.id && o.quizPrompt
                                      ? { ...o, quizPrompt: { ...o.quizPrompt, question: q } }
                                      : o
                                  ),
                                }));
                              }}
                              placeholder="Pergunta para testar o entendimento do público"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-border-subtle bg-app text-fg"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ABA 2: PÚBLICO, CANAL E EQUIPE (Simples: apenas Público + Resumo + Canal HUB) */}
      {effectiveSubTab === 'audience' && (
        <section className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="idea-target-audience" className="block font-bold text-fg">
                Público-alvo
              </label>
              <input
                id="idea-target-audience"
                type="text"
                value={doc.targetAudience}
                disabled={isLocked}
                onChange={(e) => setDoc((prev) => ({ ...prev, targetAudience: e.target.value }))}
                placeholder="Ex.: Estudantes do Ensino Médio e público geral"
                className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-elevated text-fg placeholder:text-fg-muted disabled:opacity-50"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="idea-summary" className="block font-bold text-fg">
                Resumo em uma frase
              </label>
              <input
                id="idea-summary"
                type="text"
                value={doc.summary}
                disabled={isLocked}
                onChange={(e) => setDoc((prev) => ({ ...prev, summary: e.target.value }))}
                placeholder="Ideia central que guia todo o material"
                className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-elevated text-fg placeholder:text-fg-muted disabled:opacity-50"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="idea-hub-channel" className="block font-bold text-fg">
                {isSimple ? 'Onde será publicado no HUB' : 'Canal no HUB LabDiv'}
              </label>
              <select
                id="idea-hub-channel"
                value={hubChannel}
                disabled={isLocked}
                onChange={(e) => setHubChannel(e.target.value as StudioHubChannel)}
                className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-elevated text-fg disabled:opacity-50"
              >
                {HUB_CHANNELS.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.label} ({ch.shortLabel})
                  </option>
                ))}
              </select>
            </div>

            {!isSimple && (
              <div className="space-y-1">
                <label htmlFor="idea-lang-register" className="block font-bold text-fg">
                  Tom de linguagem
                </label>
                <select
                  id="idea-lang-register"
                  value={doc.languageRegister}
                  disabled={isLocked}
                  onChange={(e) =>
                    setDoc((prev) => ({
                      ...prev,
                      languageRegister: e.target.value as HubLanguageRegister,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-elevated text-fg disabled:opacity-50"
                >
                  {LANGUAGE_REGISTER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {!isSimple && (
            <div className="space-y-3 pt-2 border-t border-border-subtle">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label htmlFor="idea-subteam" className="block font-bold text-fg">
                    Equipe responsável
                  </label>
                  <select
                    id="idea-subteam"
                    value={subteamId}
                    disabled={isLocked}
                    onChange={(e) => setSubteamId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-elevated text-fg disabled:opacity-50"
                  >
                    <option value="">Sem equipe específica</option>
                    {subteams.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="idea-visibility" className="block font-bold text-fg">
                    Visibilidade
                  </label>
                  <select
                    id="idea-visibility"
                    value={visibility}
                    disabled={isLocked}
                    onChange={(e) => setVisibility(e.target.value as ProjectVisibility)}
                    className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-elevated text-fg disabled:opacity-50"
                  >
                    <option value="org">Toda a organização</option>
                    <option value="subteam">Apenas a subequipe</option>
                    <option value="admin_only">Apenas admins</option>
                  </select>
                  {visibility === 'subteam' && !subteamId && (
                    <p className="text-xs text-warning mt-1">Selecione uma subequipe acima.</p>
                  )}
                </div>

                <div className="space-y-1">
                  <label htmlFor="idea-script-approver" className="block font-bold text-fg">
                    Quem revisa o texto
                  </label>
                  <select
                    id="idea-script-approver"
                    value={scriptApproverId}
                    disabled={isLocked}
                    onChange={(e) => setScriptApproverId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-elevated text-fg disabled:opacity-50"
                  >
                    <option value="">Padrão da organização</option>
                    {activeMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.full_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="idea-visual-approver" className="block font-bold text-fg">
                    Quem aprova o material final
                  </label>
                  <select
                    id="idea-visual-approver"
                    value={visualApproverId}
                    disabled={isLocked}
                    onChange={(e) => setVisualApproverId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-elevated text-fg disabled:opacity-50"
                  >
                    <option value="">Padrão da organização</option>
                    {activeMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Referências bibliográficas / links */}
              <div className="space-y-2">
                <span className="block font-bold text-fg">Referências e fontes</span>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={newRefInput}
                    disabled={isLocked}
                    onChange={(e) => setNewRefInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddReference();
                      }
                    }}
                    placeholder="Artigo, livro, site ou arquivo de apoio"
                    className="flex-1 px-3 py-1.5 rounded-lg border border-border-subtle bg-elevated text-fg placeholder:text-fg-muted disabled:opacity-50"
                  />
                  <button
                    type="button"
                    disabled={isLocked || !newRefInput.trim()}
                    onClick={handleAddReference}
                    className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    + Adicionar fonte
                  </button>
                </div>
                {doc.references.length > 0 && (
                  <ul className="space-y-1">
                    {doc.references.map((ref, idx) => (
                      <li
                        key={`${ref}-${idx}`}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-border-subtle bg-elevated"
                      >
                        <span className="truncate text-fg-secondary">{ref}</span>
                        {!isLocked && (
                          <button
                            type="button"
                            disabled={isLocked}
                            onClick={() => handleRemoveReference(idx)}
                            className="text-fg-muted hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer shrink-0"
                            aria-label="Remover referência"
                          >
                            <span className="material-symbols-outlined text-[15px]">close</span>
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* ABA 3 (Modo Complexo): Materiais e pedidos entre equipes */}
      {!isSimple && effectiveSubTab === 'materials' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-bold text-fg text-xs sm:text-sm">
                Materiais e pedidos entre equipes ({localRequests.length})
              </h4>
              <p className="text-[11px] text-fg-secondary">
                Solicite fotos, vídeos, artes ou experimentos para outra equipe sem sair do planejamento.
              </p>
            </div>
            {!isLocked && (
              <button
                type="button"
                disabled={isLocked}
                onClick={() =>
                  materialDialogOpen ? setMaterialDialogOpen(false) : handleOpenMaterialDialog()
                }
                className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg hover:bg-surface-hover font-bold cursor-pointer disabled:opacity-50"
              >
                {materialDialogOpen ? 'Fechar pedido' : '+ Novo pedido de material'}
              </button>
            )}
          </div>

          {materialNotice && (
            <div
              role="status"
              className="p-2.5 rounded-lg border border-border-subtle bg-elevated font-semibold text-fg"
            >
              {materialNotice}
            </div>
          )}

          {renderMaterialRequestForm()}

          {localRequests.length === 0 ? (
            <p className="text-[11px] text-fg-muted py-4 text-center border border-dashed border-border-subtle rounded-lg">
              Nenhum pedido de material registrado para este projeto.
            </p>
          ) : (
            <div className="divide-y divide-border-subtle border border-border-subtle rounded-xl bg-app">
              {localRequests.map((req) => {
                const targetTeam = subteams.find((s) => s.id === req.subteam_id)?.name;
                const urgencyText =
                  URGENCY_LABELS[req.urgency as keyof typeof URGENCY_LABELS] || req.urgency;
                const statusText = REQUEST_STATUS_LABELS[req.status] || req.status;
                return (
                  <div
                    key={req.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 px-3"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-fg truncate">{req.title}</p>
                      <p className="text-[11px] text-fg-muted">
                        {targetTeam ? `Equipe: ${targetTeam} • ` : ''}
                        Urgência: {urgencyText}
                        {req.delivery_file_path ? ` • Entrega: ${req.delivery_file_path}` : ''}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded-full border border-border-subtle text-[11px] font-semibold text-fg-secondary">
                      {statusText}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ABA 4 (Modo Complexo): Sugestões pedagógicas HUB */}
      {!isSimple && effectiveSubTab === 'suggestions' && (
        <section className="space-y-3">
          <div>
            <h4 className="font-bold text-fg text-xs sm:text-sm">
              Sugestões pedagógicas ({pedagogicalSuggestions.length} disponíveis)
            </h4>
            <p className="text-[11px] text-fg-secondary">
              Perguntas e blocos extras do HUB que ajudam a enriquecer este conteúdo sem obrigar preenchimento.
            </p>
          </div>

          {pedagogicalSuggestions.length === 0 ? (
            <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold py-2">
              Ótimo! Você já cobriu todas as sugestões pedagógicas recomendadas para este canal.
            </p>
          ) : (
            <div className="divide-y divide-border-subtle border border-border-subtle rounded-xl bg-app">
              {pedagogicalSuggestions.map((sug) => (
                <div
                  key={sug.blockType}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-bold text-fg">{sug.title}</p>
                    <p className="text-[11px] text-fg-secondary">{sug.promptQuestion}</p>
                    <p className="text-[11px] text-fg-muted">{sug.whyItMatters}</p>
                  </div>
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => handleApplySuggestion(sug)}
                    className="px-3 py-1.5 rounded-lg border border-border-subtle bg-elevated text-fg hover:bg-surface-hover font-bold shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    + Usar sugestão
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ABA 5 (Modo Complexo): Comentários da equipe */}
      {!isSimple && effectiveSubTab === 'comments' && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-bold text-fg text-xs sm:text-sm">
              Comentários da equipe ({projectComments.length})
            </h4>
            <span className="text-[11px] text-fg-muted">
              {projectComments.filter((c) => c.status === 'open').length} em aberto
            </span>
          </div>

          <form onSubmit={handleAddComment} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={commentInput}
              disabled={isLocked}
              onChange={(e) => setCommentInput(e.target.value)}
              placeholder={
                isLocked
                  ? 'Comentários bloqueados após aprovação final'
                  : 'Deixe uma dúvida, sugestão ou alinhamento sobre a ideia...'
              }
              aria-label="Novo comentário no planejamento"
              className="flex-1 px-3 py-2 rounded-lg border border-border-subtle bg-elevated text-fg placeholder:text-fg-muted disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={isLocked || commentSending || !commentInput.trim()}
              className="px-3.5 py-2 rounded-lg border border-border-subtle text-fg hover:bg-surface-hover font-bold cursor-pointer disabled:opacity-50 shrink-0"
            >
              {commentSending ? 'Enviando...' : 'Comentar'}
            </button>
          </form>

          {commentNotice && (
            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              {commentNotice}
            </p>
          )}

          {projectComments.length > 0 && (
            <div className="divide-y divide-border-subtle border border-border-subtle rounded-xl bg-app">
              {projectComments.map((cm) => (
                <div key={cm.id} className="flex items-start justify-between gap-3 p-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="font-bold text-fg">{cm.author_name || 'Membro'}</span>
                      <span className="text-fg-muted">
                        {new Date(cm.created_at).toLocaleDateString('pt-BR')}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${
                          cm.status === 'resolved'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {cm.status === 'resolved' ? 'Resolvido' : 'Em aberto'}
                      </span>
                    </div>
                    <p className="text-fg-secondary whitespace-pre-wrap">{cm.body_markdown}</p>
                  </div>
                  {!isLocked && (
                    <button
                      type="button"
                      disabled={isLocked}
                      onClick={() => void handleToggleCommentResolved(cm)}
                      className="px-2 py-1 rounded-md border border-border-subtle text-[11px] font-semibold text-fg-secondary hover:text-fg cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {cm.status === 'open' ? 'Resolver' : 'Reabrir'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <input
        ref={localResourceInputRef}
        type="file"
        className="hidden"
        onChange={handleLocalResourcePicked}
      />

      {/* Modal de Acesso ao Cofre da Organização (reuso direto do M0) */}
      <StudioVaultBrowserModal
        isOpen={vaultModalOpen}
        onClose={() => setVaultModalOpen(false)}
        onSelect={handleVaultItemSelected}
        onUploadClick={() => {
          setVaultModalOpen(false);
          setVaultNotice(
            'Para enviar um novo arquivo ao Drive da organização, use a aba Drive do painel principal.'
          );
        }}
        scope="org"
        orgSlug={orgSlug}
        organizationId={project.organization_id ?? undefined}
        orgDisplayName={orgDisplayName}
      />
    </div>
  );
}
