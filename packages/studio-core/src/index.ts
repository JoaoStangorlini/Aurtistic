// Este programa é um software livre (Licença AGPLv3)
export {
  OrganizationPostStudio,
  type OrganizationPostStudioProps,
} from './components/OrganizationPostStudio';

export {
  OrganizationBrandProvider,
  useOrganizationBrand,
  type OrganizationBrandProviderProps,
} from './components/OrganizationBrandProvider';

export {
  StudioHostAdapterProvider,
  useStudioHostAdapter,
  useOptionalStudioHostAdapter,
  createFallbackStudioHostAdapter,
  type StudioCoreHostAdapter,
  type StudioGalleryMediaItem,
  type StudioMaterialRequestSummary,
  type StudioProjectDetailPayload,
  type StudioProjectParentSummary,
  type StudioProjectDerivedSummary,
  type VaultFolderEntry,
  type VaultFileEntry,
  type VaultListErrorCode,
  type ListVaultFolderResult,
  type ProvisionOrgDriveResult,
  type ListOrgDriveTreeResult,
  type CreateOrgDriveFolderResult,
  type StudioVideoMediaSessionResult,
  type SupervisedDraftItem,
  type SyncProposalDocumentResult,
} from './host-adapter';

export {
  StudioProvider,
  useStudio,
  useOptionalStudio,
  type StudioCompareMode,
  type StudioHistoryEntry,
} from './components/StudioContext';

export {
  StudioModeProvider,
  useStudioMode,
  StudioModeToggle,
  STUDIO_PROJECT_TYPE_LABELS,
  STUDIO_PHASE_HUMAN_COPY,
} from './components/StudioModeContext';

export { StudioEngineErrorBoundary } from './components/StudioEngineErrorBoundary';
export { StudioKaTeXSpan, type StudioKaTeXSpanProps } from './components/StudioKaTeXSpan';
export { StudioLatexFormulaBox, type StudioLatexFormulaBoxProps } from './components/StudioLatexFormulaBox';
export {
  StudioBranchManagerPanel,
  type StudioBranchManagerPanelProps,
} from './components/StudioBranchManagerPanel';
export {
  StudioAvScriptEditor,
  type StudioAvScriptEditorProps,
} from './components/StudioAvScriptEditor';
export {
  StudioProjectShareModal,
  type StudioProjectShareModalProps,
} from './components/StudioProjectShareModal';
export {
  StudioProjectPreviewView,
  type StudioProjectPreviewViewProps,
} from './components/StudioProjectPreviewView';
export {
  StudioProjectSummaryBuilder,
  type StudioProjectSummaryBuilderProps,
} from './components/StudioProjectSummaryBuilder';

export * from './components/types';
export * from './types/studio-projects';
export * from './types/organizations';
export * from './types/studio-suite-contracts';
export * from './components/motion/motion-contracts';
export * from './lib/katex-lazy';
export * from './lib/latex-formula-catalog';
export * from './lib/org-brand-tokens';
export * from './lib/theme-config';
export * from './lib/union-contracts';
export * from './lib/methodology-schema';
export * from './lib/hub-methodology-kit';
export * from './lib/studio-idb';
export * from './lib/studio-local-recovery';
export * from './lib/canvas-formats';
export * from './lib/phase-transitions';
export * from './lib/org-drive-paths';
export * from './lib/org-drive-tree';
export * from './lib/av-script-schema';
export * from './lib/summary-card-exporter';
export * from './lib/script-pdf-exporter';
