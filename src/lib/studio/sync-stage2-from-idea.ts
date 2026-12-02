// Este programa é um software livre (Licença AGPLv3)
import type { createClient } from '@/utils/supabase/server';
import { createAdminClient } from '@/utils/supabase/admin';
import {
  generateCaptionMarkdownFromMethodology,
  generatePublicProposalMarkdown,
  generateScriptMarkdownFromMethodology,
  hasMeaningfulMethodology,
  parseProjectMethodology,
  type StudioMethodologyDimensionDefinition,
} from '@/lib/studio/methodology-schema';
import {
  isInitialCaptionScaffold,
  isInitialProposalScaffold,
  isInitialScriptScaffold,
  normalizeProposalText,
} from '@/lib/studio/proposta-sync';
import type {
  StudioDocumentBranch,
  StudioMethodologyDimensionRow,
  StudioProject,
  StudioProjectDocument,
} from '@/types/studio-projects';

type DbClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Sincroniza automaticamente `proposta.md`, `roteiro.md` e `legenda.md` com os dados da Etapa 1
 * apenas quando o conteúdo na branch `main` ainda corresponde ao scaffold genérico inicial
 * (nunca sobrescreve edições humanas).
 */
export async function syncUntouchedPhase2DocsFromIdea(
  db: DbClient,
  project: StudioProject,
  actorUserId: string,
  options?: { organizationName?: string | null; subteamName?: string | null }
): Promise<boolean> {
  if (project.phase === 'aprovado' || project.phase === 'arquivado') return false;
  if (project.project_type === 'latex') return false;

  const methodologyDoc = parseProjectMethodology({
    methodology_json: project.methodology_json,
    objectives_markdown: project.objectives_markdown,
    methodology_markdown: project.methodology_markdown,
    target_audience: project.target_audience,
    summary: project.summary,
  });

  if (!hasMeaningfulMethodology(methodologyDoc)) return false;

  const writer = (createAdminClient() as unknown as DbClient | null) ?? db;

  const [docsRes, branchesRes] = await Promise.all([
    writer
      .from('studio_project_documents')
      .select('*')
      .eq('project_id', project.id),
    writer
      .from('studio_document_branches')
      .select('*')
      .eq('project_id', project.id)
      .eq('is_main', true)
      .is('deleted_at', null),
  ]);

  const docs = (docsRes.data || []) as StudioProjectDocument[];
  const mainBranches = (branchesRes.data || []) as StudioDocumentBranch[];
  const branchByDocId = new Map(mainBranches.map((b) => [b.document_id, b]));

  const proposalDoc =
    docs.find((d) => d.doc_kind === 'proposta') ||
    docs.find((d) => d.file_path.toLowerCase() === 'proposta.md');
  const scriptDoc =
    docs.find((d) => d.doc_kind === 'roteiro') ||
    docs.find((d) => d.file_path.toLowerCase() === 'roteiro.md');
  const captionDoc =
    docs.find((d) => d.doc_kind === 'legenda') ||
    docs.find((d) => d.file_path.toLowerCase() === 'legenda.md');

  const proposalBranch = proposalDoc ? branchByDocId.get(proposalDoc.id) : undefined;
  const scriptBranch = scriptDoc ? branchByDocId.get(scriptDoc.id) : undefined;
  const captionBranch = captionDoc ? branchByDocId.get(captionDoc.id) : undefined;

  const shouldUpdateProposal = Boolean(
    proposalBranch && isInitialProposalScaffold(proposalBranch.current_content)
  );
  const shouldUpdateScript = Boolean(
    scriptBranch && isInitialScriptScaffold(scriptBranch.current_content)
  );
  const shouldUpdateCaption = Boolean(
    captionBranch && isInitialCaptionScaffold(captionBranch.current_content)
  );
  const shouldCreateCaption = !captionDoc;

  if (!shouldUpdateProposal && !shouldUpdateScript && !shouldUpdateCaption && !shouldCreateCaption) {
    return false;
  }

  const [orgRes, subRes, dimsRes] = await Promise.all([
    options?.organizationName !== undefined
      ? Promise.resolve({ data: { name: options.organizationName } })
      : writer
          .from('organizations')
          .select('name')
          .eq('id', project.organization_id)
          .maybeSingle(),
    options?.subteamName !== undefined
      ? Promise.resolve({ data: { name: options.subteamName } })
      : project.subteam_id
        ? writer
            .from('organization_subteams')
            .select('name')
            .eq('id', project.subteam_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    writer
      .from('studio_methodology_dimensions')
      .select('*')
      .or(`organization_id.is.null,organization_id.eq.${project.organization_id}`)
      .eq('is_active', true)
      .order('display_order', { ascending: true }),
  ]);

  const extraDimensionCatalog: StudioMethodologyDimensionDefinition[] = (
    (dimsRes.data || []) as StudioMethodologyDimensionRow[]
  ).map((r) => ({
    dimensionKey: r.dimension_key,
    label: r.label,
    shortLabel: r.label,
    description: r.description || '',
    promptQuestion: r.prompt_question || '',
    placeholder: r.placeholder || '',
    tier: r.tier,
    displayOrder: r.display_order,
  }));

  const context = {
    title: project.title,
    projectType: project.project_type,
    hubChannel: project.hub_channel || null,
    organizationName: orgRes.data?.name || null,
    subteamName: subRes.data?.name || null,
    methodologyVersion:
      typeof project.methodology_version === 'number' ? project.methodology_version : 1,
    extraDimensionCatalog,
  };

  let changed = false;
  const now = new Date().toISOString();

  const applyBranchUpdate = async (
    doc: StudioProjectDocument,
    branch: StudioDocumentBranch,
    nextContent: string
  ) => {
    if (normalizeProposalText(branch.current_content) === normalizeProposalText(nextContent)) {
      return;
    }
    const nextVersion = branch.current_version + 1;
    const { data: commitRow } = await writer
      .from('studio_document_commits')
      .insert({
        document_id: doc.id,
        branch_id: branch.id,
        parent_commit_id: branch.head_commit_id || null,
        version_number: nextVersion,
        content: nextContent,
        commit_message: 'Sincronização automática com Ideia e Planejamento (Etapa 1)',
        author_id: actorUserId,
        approval_status: 'auto_accepted',
      })
      .select('id')
      .single();

    await writer
      .from('studio_document_branches')
      .update({
        current_content: nextContent,
        current_version: nextVersion,
        head_commit_id: commitRow?.id || branch.head_commit_id || null,
        updated_at: now,
      })
      .eq('id', branch.id);
    changed = true;
  };

  if (shouldUpdateProposal && proposalDoc && proposalBranch) {
    await applyBranchUpdate(
      proposalDoc,
      proposalBranch,
      generatePublicProposalMarkdown(context, methodologyDoc)
    );
  }

  if (shouldUpdateScript && scriptDoc && scriptBranch) {
    await applyBranchUpdate(
      scriptDoc,
      scriptBranch,
      generateScriptMarkdownFromMethodology(context, methodologyDoc)
    );
  }

  if (shouldUpdateCaption && captionDoc && captionBranch) {
    await applyBranchUpdate(
      captionDoc,
      captionBranch,
      generateCaptionMarkdownFromMethodology(context, methodologyDoc)
    );
  } else if (shouldCreateCaption) {
    const captionContent = generateCaptionMarkdownFromMethodology(context, methodologyDoc);
    const { data: docRow } = await writer
      .from('studio_project_documents')
      .insert({
        project_id: project.id,
        file_path: 'legenda.md',
        doc_kind: 'legenda',
        created_by: actorUserId,
      })
      .select('id')
      .single();

    if (docRow?.id) {
      const { data: brRow } = await writer
        .from('studio_document_branches')
        .insert({
          document_id: docRow.id,
          project_id: project.id,
          branch_name: 'main',
          is_main: true,
          current_content: captionContent,
          current_version: 1,
          status: 'open',
          created_by: actorUserId,
        })
        .select('id')
        .single();

      if (brRow?.id) {
        const { data: cRow } = await writer
          .from('studio_document_commits')
          .insert({
            document_id: docRow.id,
            branch_id: brRow.id,
            version_number: 1,
            content: captionContent,
            commit_message: 'Criação com base em Ideia e Planejamento (Etapa 1)',
            author_id: actorUserId,
            approval_status: 'auto_accepted',
          })
          .select('id')
          .single();
        if (cRow?.id) {
          await writer
            .from('studio_document_branches')
            .update({ base_commit_id: cRow.id, head_commit_id: cRow.id })
            .eq('id', brRow.id);
        }
      }
      changed = true;
    }
  }

  return changed;
}
