// Este programa é um software livre (Licença AGPLv3)
'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import {
  getEdgeStorageServerUrl,
  issueUserStorageSession,
  issueOrganizationVaultSession,
} from '@/lib/edge-ticket';
import type {
  AspectRatioKey,
  StudioDraft,
  StudioProject,
  StudioProjectType,
  StudioSlide,
} from '@aurtistic/studio-core';

export type TransferSource =
  | {
    type: 'draft';
    draftId?: string;
    slotIndex?: number;
    orgSlug?: string | null;
    /** Fallback snapshot when draft is only in local state/storage */
    draftSnapshot?: StudioDraft;
  }
  | {
    type: 'project';
    projectId: string;
    branchId?: string;
  };

export type TransferDestination =
  | {
    type: 'draft';
    orgSlug?: string | null;
    slotIndex?: number;
    title?: string;
  }
  | {
    type: 'project';
    organizationId: string;
    orgSlug: string;
    /** Existing project ID; if omitted, creates a new project */
    targetProjectId?: string;
    newProjectTitle?: string;
    projectType?: StudioProjectType;
    subteamId?: string | null;
    branchMode: 'personal' | 'main' | 'new';
    newBranchName?: string;
    /** Explicit confirmation to overwrite instead of appending slides */
    overwriteBranch?: boolean;
  };

export interface TransferStudioAssetInput {
  mode: 'move' | 'copy';
  source: TransferSource;
  destination: TransferDestination;
}

export interface TransferStudioAssetResult {
  ok: boolean;
  error?: string;
  targetProjectId?: string;
  targetBranchId?: string;
  targetBranchName?: string;
  targetDraftId?: string;
  project?: StudioProject;
  mediaClonedCount?: number;
  mediaWarnings?: string[];
}

function freshId(prefix: string, idx: number): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${prefix}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`;
}

function cloneLayersWithFreshIds(layers: StudioSlide['layers']): StudioSlide['layers'] {
  const idMap = new Map<string, string>();
  const mapId = (oldId: unknown, prefix: string, idx: number): string | undefined => {
    if (typeof oldId !== 'string' || !oldId) return undefined;
    if (!idMap.has(oldId)) idMap.set(oldId, freshId(prefix, idx));
    return idMap.get(oldId);
  };

  return layers.map((layer: StudioSlide['layers'][number], idx: number) => {
    const anyLayer = layer as unknown as Record<string, unknown>;
    const newId = mapId(anyLayer.id, 'layer', idx) ?? freshId('layer', idx);
    const newGroupId = mapId(anyLayer.groupId, 'grp', idx);
    const newClipGroupId = mapId(anyLayer.clipGroupId, 'clip', idx);
    const newMaskLayerId = mapId(anyLayer.maskLayerId, 'mask', idx);
    return {
      ...layer,
      id: newId,
      ...(newGroupId ? { groupId: newGroupId } : {}),
      ...(newClipGroupId ? { clipGroupId: newClipGroupId } : {}),
      ...(newMaskLayerId ? { maskLayerId: newMaskLayerId } : {}),
    } as StudioSlide['layers'][number];
  });
}

function cloneSlidesWithFreshIds(slides: StudioSlide[]): StudioSlide[] {
  return slides.map((slide, idx) => ({
    ...slide,
    id: freshId('slide', idx),
    layers: Array.isArray(slide.layers) ? cloneLayersWithFreshIds(slide.layers) : [],
  }));
}

/**
 * Q4: Varre slides[].layers procurando referências de mídia pessoal (vaultFileId / vaultRef / URLs /api/vault/*)
 * e copia cada arquivo individual para `.studio-assets/<projectId>/<arquivo>` no drive da organização via `POST /api/vault/copy-to-org`.
 */
async function resolvePersonalMediaForOrg(
  slides: StudioSlide[],
  organizationId: string,
  targetProjectId: string,
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<{
  slides: StudioSlide[];
  clonedCount: number;
  warnings: string[];
}> {
  let clonedCount = 0;
  const warnings: string[] = [];
  const personalPaths = new Set<string>();

  const extractRelPath = (layer: Record<string, unknown>): string => {
    const vaultRef = layer.vaultRef as Record<string, unknown> | undefined;
    const src = typeof layer.src === 'string' ? layer.src : undefined;
    const isPersonalVault =
      vaultRef?.source === 'personal' ||
      (src && (src.includes('/api/vault/') || src.includes('/api/tenant/')) && src.includes('scope=personal'));
    if (!isPersonalVault) return '';

    return (
      (typeof vaultRef?.relativePath === 'string' && vaultRef.relativePath) ||
      (typeof vaultRef?.relPath === 'string' && vaultRef.relPath) ||
      (typeof vaultRef?.path === 'string' && vaultRef.path) ||
      (typeof layer.vaultRelativePath === 'string' && layer.vaultRelativePath) ||
      (() => {
        if (!src) return '';
        try {
          const u = new URL(src, 'http://localhost');
          return u.searchParams.get('path') || u.searchParams.get('relPath') || '';
        } catch {
          return '';
        }
      })()
    );
  };

  const collectLayerPaths = (layer: Record<string, unknown>) => {
    const rel = extractRelPath(layer);
    if (rel) personalPaths.add(rel);
    if (Array.isArray(layer.children)) {
      for (const child of layer.children as Record<string, unknown>[]) collectLayerPaths(child);
    }
    if (layer.mask && typeof layer.mask === 'object') collectLayerPaths(layer.mask as Record<string, unknown>);
    if (layer.clip && typeof layer.clip === 'object') collectLayerPaths(layer.clip as Record<string, unknown>);
    if (Array.isArray(layer.masks)) {
      for (const m of layer.masks as Record<string, unknown>[]) {
        const mRel = typeof m.vaultRelativePath === 'string' ? m.vaultRelativePath : '';
        const mRef = m.vaultRef as Record<string, unknown> | undefined;
        const isPersonalMask =
          mRef?.scopeType === 'user' ||
          mRef?.source === 'personal' ||
          (mRel && !mRef?.organizationId);
        if (mRel && isPersonalMask) personalPaths.add(mRel);
      }
    }
  };

  for (const slide of slides) {
    if (!Array.isArray(slide.layers)) continue;
    for (const layer of slide.layers) {
      collectLayerPaths(layer as unknown as Record<string, unknown>);
    }
  }

  // Executa POST /api/vault/copy-to-org server-side para cada arquivo pessoal único
  const copiedMap = new Map<string, { orgRelPath: string; streamUrl: string }>();
  if (personalPaths.size > 0) {
    const serverUrl = getEdgeStorageServerUrl();
    if (!serverUrl) {
      warnings.push('Servidor Edge Storage indisponível para copiar mídias pessoais.');
    } else {
      try {
        const [userSession, orgSession] = await Promise.all([
          issueUserStorageSession(supabase, userId),
          issueOrganizationVaultSession(supabase, userId, organizationId),
        ]);
        for (const relPath of personalPaths) {
          try {
            const copyRes = await fetch(`${serverUrl}/api/vault/copy-to-org`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-tenant-ticket': userSession.vaultTicket.ticket,
                'x-org-ticket': orgSession.vaultTicket.ticket,
              },
              body: JSON.stringify({
                sourceRelPath: relPath,
                projectId: targetProjectId,
              }),
              signal: AbortSignal.timeout(10000),
            });
            const copyJson = await copyRes.json().catch(() => ({}));
            if (copyRes.ok && copyJson.ok && copyJson.orgRelPath) {
              copiedMap.set(relPath, {
                orgRelPath: String(copyJson.orgRelPath),
                streamUrl: String(copyJson.streamUrl || ''),
              });
            } else {
              warnings.push(`Falha ao copiar "${relPath}": ${copyJson.error || `HTTP ${copyRes.status}`}`);
            }
          } catch (err: unknown) {
            warnings.push(`Erro ao copiar "${relPath}": ${err instanceof Error ? err.message : 'erro desconhecido'}`);
          }
        }
      } catch (err: unknown) {
        warnings.push(`Falha ao emitir sessões do Cofre: ${err instanceof Error ? err.message : 'erro desconhecido'}`);
      }
    }
  }

  const rewriteLayerMedia = (
    layer: Record<string, unknown>,
  ): Record<string, unknown> => {
    const vaultRef = layer.vaultRef as Record<string, unknown> | undefined;
    const src = typeof layer.src === 'string' ? layer.src : undefined;
    const relPath = extractRelPath(layer);
    const copied = relPath ? copiedMap.get(relPath) : undefined;
    const isPersonalVault =
      Boolean(relPath) ||
      vaultRef?.source === 'personal' ||
      (src && src.includes('/api/vault/') && src.includes('scope=personal'));

    let next: Record<string, unknown> = { ...layer };
    if (isPersonalVault) {
      clonedCount += 1;
      const finalRelPath = copied?.orgRelPath || relPath || undefined;
      if (vaultRef) {
        next.vaultRef = {
          ...vaultRef,
          source: 'org_vault',
          sharedToOrgId: organizationId,
          sharedToProjectId: targetProjectId,
          relativePath: finalRelPath,
          scopedFilePath: finalRelPath,
        };
      }
      if (finalRelPath) {
        next.vaultRelativePath = finalRelPath;
      }
      if (copied?.streamUrl) {
        next.src = copied.streamUrl;
        next.resolvedUrl = undefined;
      } else if (src && src.includes('scope=personal')) {
        next.src = src.replace(
          'scope=personal',
          `scope=org&orgId=${encodeURIComponent(organizationId)}&projectId=${encodeURIComponent(targetProjectId)}`,
        );
      }
    }

    if (Array.isArray(layer.children)) {
      next.children = (layer.children as Record<string, unknown>[]).map(rewriteLayerMedia);
    }
    if (layer.mask && typeof layer.mask === 'object') {
      next.mask = rewriteLayerMedia(layer.mask as Record<string, unknown>);
    }
    if (layer.clip && typeof layer.clip === 'object') {
      next.clip = rewriteLayerMedia(layer.clip as Record<string, unknown>);
    }
    if (Array.isArray(layer.masks)) {
      next.masks = (layer.masks as Record<string, unknown>[]).map((m) => {
        const mRel = typeof m.vaultRelativePath === 'string' ? m.vaultRelativePath : '';
        const mCopied = mRel ? copiedMap.get(mRel) : undefined;
        if (!mCopied) return m;
        clonedCount += 1;
        return {
          ...m,
          vaultRelativePath: mCopied.orgRelPath,
          vaultRef: {
            ...(typeof m.vaultRef === 'object' && m.vaultRef ? (m.vaultRef as Record<string, unknown>) : {}),
            scopeType: 'org',
            organizationId,
            relativePath: mCopied.orgRelPath,
          },
          resolvedUrl: mCopied.streamUrl || undefined,
        };
      });
    }
    return next;
  };

  const updatedSlides = slides.map((slide) => {
    if (!Array.isArray(slide.layers)) return slide;
    const nextLayers = slide.layers.map(
      (layer: StudioSlide['layers'][number]) =>
        rewriteLayerMedia(layer as unknown as Record<string, unknown>) as unknown as StudioSlide['layers'][number],
    );
    return { ...slide, layers: nextLayers };
  });

  return { slides: updatedSlides, clonedCount, warnings };
}

export async function listUserOrganizationsAction(): Promise<
  Array<{ id: string; slug: string; name: string }>
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data } = await supabase
    .from('organization_members')
    .select('organization:organizations(id, slug, name)')
    .eq('user_id', user.id);

  if (!Array.isArray(data)) return [];
  const orgs: Array<{ id: string; slug: string; name: string }> = [];
  for (const row of data) {
    const org = (row as { organization?: { id?: string; slug?: string; name?: string } | null })
      ?.organization;
    if (org?.id && org?.slug) {
      orgs.push({ id: org.id, slug: org.slug, name: org.name || org.slug });
    }
  }
  return orgs;
}

export async function transferStudioAssetAction(
  input: TransferStudioAssetInput,
): Promise<TransferStudioAssetResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, error: 'Não autenticado.' };
  }

  // 1. Carregar slides, aspectRatio e título da origem
  let sourceTitle = 'Arte transferida';
  let sourceAspectRatio: AspectRatioKey = '1:1';
  let sourceSlides: StudioSlide[] = [];
  let sourceDraftIdToRelease: string | null = null;

  if (input.source.type === 'draft') {
    if (input.source.draftId) {
      let draftQ = supabase
        .from('studio_draft_versions')
        .select('id, org_id, title, aspect_ratio, draft_payload, user_id')
        .eq('user_id', user.id);
      if (/^[0-9a-f-]{36}$/i.test(input.source.draftId)) {
        draftQ = draftQ.or(`id.eq.${input.source.draftId},draft_id.eq.${input.source.draftId}`);
      } else {
        draftQ = draftQ.eq('draft_id', input.source.draftId);
      }
      const { data: draftRow } = await draftQ.maybeSingle();

      if (draftRow) {
        const payload = draftRow.draft_payload as { slides?: StudioSlide[] } | null;
        sourceTitle = (draftRow.title as string) || sourceTitle;
        sourceAspectRatio = ((draftRow.aspect_ratio as string) || '1:1') as AspectRatioKey;
        sourceSlides = Array.isArray(payload?.slides) ? payload.slides : [];
        if (input.mode === 'move') {
          sourceDraftIdToRelease = draftRow.id as string;
        }
      }
    }

    if (sourceSlides.length === 0 && input.source.draftSnapshot) {
      sourceTitle = input.source.draftSnapshot.title || sourceTitle;
      sourceAspectRatio = input.source.draftSnapshot.aspectRatio || '1:1';
      sourceSlides = Array.isArray(input.source.draftSnapshot.slides)
        ? input.source.draftSnapshot.slides
        : [];
    }
  } else {
    // Origem: Projeto (e opcionalmente branch específica)
    const { data: proj, error: projErr } = await supabase
      .from('studio_projects')
      .select('id, title, canvas_aspect_ratio, canvas_payload')
      .eq('id', input.source.projectId)
      .maybeSingle();

    if (projErr || !proj) {
      return { ok: false, error: 'Projeto de origem não encontrado ou sem permissão.' };
    }

    sourceTitle = (proj.title as string) || sourceTitle;
    sourceAspectRatio = ((proj.canvas_aspect_ratio as string) || '1:1') as AspectRatioKey;
    const payload = (proj.canvas_payload as { slides?: StudioSlide[] } | null) ?? {};
    sourceSlides = Array.isArray(payload.slides) ? payload.slides : [];

    if (input.source.branchId) {
      const { data: branchRow } = await supabase
        .from('studio_project_canvas_branches')
        .select('canvas_aspect_ratio, canvas_payload')
        .eq('id', input.source.branchId)
        .eq('project_id', input.source.projectId)
        .maybeSingle();
      if (branchRow) {
        sourceAspectRatio = ((branchRow.canvas_aspect_ratio as string) || sourceAspectRatio) as AspectRatioKey;
        const bPayload = (branchRow.canvas_payload as { slides?: StudioSlide[] } | null) ?? {};
        if (Array.isArray(bPayload.slides)) {
          sourceSlides = bPayload.slides;
        }
      }
    }
  }

  if (sourceSlides.length === 0) {
    return { ok: false, error: 'Nenhum slide encontrado na origem para transferir.' };
  }

  // 2. Gravar no destino
  if (input.destination.type === 'draft') {
    const targetTitle = input.destination.title?.trim() || `${sourceTitle} (Cópia)`;
    const clonedSlides = cloneSlidesWithFreshIds(sourceSlides);
    const draftId = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const scopeKey = input.destination.orgSlug ? `org:${input.destination.orgSlug}` : `personal:${user.id}`;
    const { data: inserted, error: insertErr } = await supabase
      .from('studio_draft_versions')
      .insert({
        user_id: user.id,
        org_id: null,
        scope_key: scopeKey,
        slot_index: input.destination.slotIndex ?? null,
        draft_id: draftId,
        title: targetTitle,
        aspect_ratio: sourceAspectRatio,
        editor_type: 'imagem',
        draft_payload: {
          id: draftId,
          title: targetTitle,
          aspectRatio: sourceAspectRatio,
          slides: clonedSlides,
          updatedAt: new Date().toISOString(),
        },
        revision: 1,
        last_saved_by: user.id,
      })
      .select('id')
      .single();

    if (insertErr || !inserted) {
      return { ok: false, error: insertErr?.message ?? 'Falha ao salvar rascunho de destino.' };
    }

    // Só libera rascunho de origem após confirmação do destino
    if (sourceDraftIdToRelease && input.mode === 'move') {
      await supabase
        .from('studio_draft_versions')
        .update({ deleted_at: new Date().toISOString(), deleted_by: user.id })
        .eq('id', sourceDraftIdToRelease)
        .eq('user_id', user.id);
    }

    return { ok: true, targetDraftId: inserted.id as string };
  }

  // Destino: Projeto em Organização
  const dest = input.destination;
  let targetProjectId = dest.targetProjectId;
  let createdProject: StudioProject | undefined;

  if (!targetProjectId) {
    // Criar novo projeto na organização
    const newTitle = dest.newProjectTitle?.trim() || sourceTitle;
    const { data: created, error: createErr } = await supabase
      .from('studio_projects')
      .insert({
        organization_id: dest.organizationId,
        title: newTitle,
        project_type: dest.projectType ?? 'post',
        phase: 'criacao',
        subteam_id: dest.subteamId ?? null,
        created_by: user.id,
        canvas_aspect_ratio: sourceAspectRatio,
        canvas_payload: { slides: [] },
        canvas_version: 1,
      })
      .select('*')
      .single();

    if (createErr || !created) {
      return { ok: false, error: createErr?.message ?? 'Falha ao criar projeto de destino.' };
    }
    targetProjectId = created.id as string;
    createdProject = created as unknown as StudioProject;
  }

  // Q4: Resolver mídias pessoais para a organização de destino antes de gravar
  const mediaRes = await resolvePersonalMediaForOrg(
    cloneSlidesWithFreshIds(sourceSlides),
    dest.organizationId,
    targetProjectId,
    supabase,
    user.id,
  );
  const incomingSlides = mediaRes.slides;

  // Resolver branch de destino
  let targetBranchId: string | undefined;
  let targetBranchName = 'main';

  if (dest.branchMode === 'main') {
    const { data: canWriteMain } = await supabase.rpc('is_org_admin_of_project', {
      p_project_id: targetProjectId,
    });
    if (canWriteMain === false) {
      return { ok: false, error: 'Sem permissão para gravar diretamente na branch main.' };
    }
    targetBranchName = 'main';
    const { data: mainBranch } = await supabase
      .from('studio_project_canvas_branches')
      .select('id, canvas_aspect_ratio, canvas_payload, revision')
      .eq('project_id', targetProjectId)
      .eq('is_main', true)
      .maybeSingle();

    if (mainBranch) {
      targetBranchId = mainBranch.id as string;
      const existingPayload = (mainBranch.canvas_payload as { slides?: StudioSlide[] } | null) ?? {};
      const existingSlides = Array.isArray(existingPayload.slides) ? existingPayload.slides : [];
      const finalSlides = dest.overwriteBranch
        ? incomingSlides
        : [...existingSlides, ...incomingSlides];
      const finalAspectRatio =
        existingSlides.length > 0 && mainBranch.canvas_aspect_ratio
          ? (mainBranch.canvas_aspect_ratio as AspectRatioKey)
          : sourceAspectRatio;

      const { error: upBranchErr } = await supabase
        .from('studio_project_canvas_branches')
        .update({
          canvas_payload: { slides: finalSlides },
          canvas_aspect_ratio: finalAspectRatio,
          revision: ((mainBranch.revision as number) || 1) + 1,
          last_saved_by: user.id,
          updated_at: new Date().toISOString(),
        })
        .eq('id', targetBranchId);

      if (upBranchErr) {
        return { ok: false, error: upBranchErr.message };
      }

      // Sincroniza também studio_projects.canvas_payload quando destino é main
      await supabase
        .from('studio_projects')
        .update({
          canvas_payload: { slides: finalSlides },
          canvas_aspect_ratio: sourceAspectRatio,
          updated_at: new Date().toISOString(),
        })
        .eq('id', targetProjectId);
    } else {
      const { data: insMain, error: insMainErr } = await supabase
        .from('studio_project_canvas_branches')
        .insert({
          project_id: targetProjectId,
          branch_name: 'main',
          is_main: true,
          owner_user_id: user.id,
          canvas_aspect_ratio: sourceAspectRatio,
          canvas_payload: { slides: incomingSlides },
          revision: 1,
          last_saved_by: user.id,
        })
        .select('id')
        .single();

      if (insMainErr || !insMain) {
        return { ok: false, error: insMainErr?.message ?? 'Falha ao criar branch main.' };
      }
      targetBranchId = insMain.id as string;
    }
  } else {
    // 'personal' ou 'new'
    const desiredName =
      dest.branchMode === 'new' && dest.newBranchName?.trim()
        ? dest.newBranchName.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-')
        : `user-${user.id.slice(0, 8)}`;
    targetBranchName = desiredName;

    const { data: existingBranch } = await supabase
      .from('studio_project_canvas_branches')
      .select('id, canvas_payload, revision')
      .eq('project_id', targetProjectId)
      .eq('branch_name', desiredName)
      .maybeSingle();

    if (existingBranch) {
      targetBranchId = existingBranch.id as string;
      const existingPayload = (existingBranch.canvas_payload as { slides?: StudioSlide[] } | null) ?? {};
      const existingSlides = Array.isArray(existingPayload.slides) ? existingPayload.slides : [];
      const finalSlides = dest.overwriteBranch
        ? incomingSlides
        : [...existingSlides, ...incomingSlides];

      const { error: upErr } = await supabase
        .from('studio_project_canvas_branches')
        .update({
          canvas_payload: { slides: finalSlides },
          canvas_aspect_ratio: sourceAspectRatio,
          revision: ((existingBranch.revision as number) || 1) + 1,
          last_saved_by: user.id,
          updated_at: new Date().toISOString(),
        })
        .eq('id', targetBranchId);

      if (upErr) {
        return { ok: false, error: upErr.message };
      }
    } else {
      // Ao criar branch pessoal automaticamente, herda slides da main se existir
      let baseSlides: StudioSlide[] = [];
      let baseAspectRatio: AspectRatioKey = sourceAspectRatio;
      if (dest.branchMode === 'personal') {
        const { data: mainRef } = await supabase
          .from('studio_project_canvas_branches')
          .select('canvas_aspect_ratio, canvas_payload')
          .eq('project_id', targetProjectId)
          .eq('is_main', true)
          .maybeSingle();
        if (mainRef) {
          const mPayload = (mainRef.canvas_payload as { slides?: StudioSlide[] } | null) ?? {};
          if (Array.isArray(mPayload.slides) && mPayload.slides.length > 0) {
            baseSlides = mPayload.slides;
            baseAspectRatio = (mainRef.canvas_aspect_ratio as AspectRatioKey) || sourceAspectRatio;
          }
        }
      }

      const { data: insBranch, error: insErr } = await supabase
        .from('studio_project_canvas_branches')
        .insert({
          project_id: targetProjectId,
          branch_name: desiredName,
          is_main: false,
          owner_user_id: user.id,
          canvas_aspect_ratio: baseAspectRatio,
          canvas_payload: { slides: [...baseSlides, ...incomingSlides] },
          revision: 1,
          last_saved_by: user.id,
        })
        .select('id')
        .single();

      if (insErr || !insBranch) {
        return { ok: false, error: insErr?.message ?? 'Falha ao criar branch de destino.' };
      }
      targetBranchId = insBranch.id as string;
    }
  }

  // Regra de segurança:
  // - Rascunho -> Projeto em Mover só libera o slot após confirmação do destino
  // - Projeto A -> Projeto B nunca arquiva/exclui o Projeto A
  if (input.source.type === 'draft' && sourceDraftIdToRelease && input.mode === 'move') {
    await supabase
      .from('studio_draft_versions')
      .update({ deleted_at: new Date().toISOString(), deleted_by: user.id })
      .eq('id', sourceDraftIdToRelease)
      .eq('user_id', user.id);
  }

  revalidatePath(`/organizacoes/${dest.orgSlug}`);

  return {
    ok: true,
    targetProjectId,
    targetBranchId,
    targetBranchName,
    project: createdProject,
    mediaClonedCount: mediaRes.clonedCount,
    mediaWarnings: mediaRes.warnings,
  };
}
