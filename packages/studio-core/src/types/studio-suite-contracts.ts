// Este programa é um software livre (Licença AGPLv3)
// Contratos congelados da Suíte Criativa V4 (Aurtistic × HUB LabDiv) — Wave 0
// Regra absoluta: zero imports '@/', zero dependências de DOM/framework nos tipos.

import type {
  VideoAspectPreset,
  VideoAudioTrackItem,
  VideoClipItem,
  VideoExportCapabilityReport,
  VideoFilterPreset,
  VideoSubtitleCue,
} from '../lib/video-editor-engine';

// ============================================================================
// 1. TEXTO WORD/DOCS & LATEX DUAL
// ============================================================================

export type LatexDocSyntax = 'markdown' | 'latex';
export type RichDocAlign = 'left' | 'center' | 'right' | 'justify';
export type RichDocCalloutKind = 'NOTE' | 'TIP' | 'IMPORTANT' | 'WARNING' | 'CAUTION';
export type RichDocMarginPreset = 'normal' | 'compact' | 'wide' | 'none';

export interface RichDocOutlineItem {
  id: string;
  level: 1 | 2 | 3;
  text: string;
  lineIndex?: number;
  offset?: number;
}

export interface LatexBibEntry {
  key: string;
  entryType: string;
  title?: string;
  author?: string;
  year?: string;
  raw?: string;
}

export interface LatexSectionOutlineItem {
  id: string;
  level: 1 | 2 | 3;
  title: string;
  lineNumber: number;
}

// ============================================================================
// 2. EDITOR GRÁFICO VETORIAL (1C <-> 1D)
// ============================================================================

export type VectorUnit = 'px' | 'mm' | 'cm';

export type VectorNodeKind =
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'polygon'
  | 'star'
  | 'path'
  | 'text'
  | 'math'
  | 'qrcode'
  | 'image'
  | 'group'
  | 'chart';

export interface BezierAnchor {
  x: number;
  y: number;
  inHandle?: { x: number; y: number } | null;
  outHandle?: { x: number; y: number } | null;
  cornerMode?: 'corner' | 'smooth' | 'symmetric';
}

export interface VectorGradientSpec {
  kind: 'linear' | 'radial';
  angleDeg?: number;
  stops: Array<{ offset: number; color: string }>;
}

export interface VectorBackgroundSpec {
  kind: 'solid' | 'gradient' | 'pattern' | 'paper';
  color: string;
  secondaryColor?: string;
  gradient?: VectorGradientSpec;
  patternType?: 'grid' | 'dots' | 'lines';
}

export interface VectorGuideLine {
  id: string;
  axis: 'x' | 'y';
  position: number;
  locked?: boolean;
  kind?: 'user' | 'fold' | 'safe';
}

export interface VectorGroup {
  id: string;
  name: string;
  nodeIds: string[];
  locked?: boolean;
  hidden?: boolean;
}

export interface VectorClippingMask {
  shapeNodeId?: string;
  kind: 'rect' | 'ellipse' | 'polygon' | 'path';
  pathData?: string;
  anchors?: BezierAnchor[];
  zoom: number;
  panX: number;
  panY: number;
}

export interface VectorChartSpec {
  chartKind: 'bar_v' | 'bar_h' | 'line' | 'diagram';
  title?: string;
  labels: string[];
  values: number[];
  colors?: string[];
  showValues?: boolean;
  showGrid?: boolean;
}

export interface VectorSvgSubPath {
  d: string;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
}

export interface VectorVaultRef {
  relativePath: string;
  scopeType: 'org' | 'user';
  orgSlug?: string;
  fileName?: string;
}

export interface VectorNode {
  id: string;
  kind: VectorNodeKind;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
  groupId?: string | null;
  fill?: string;
  fillGradient?: VectorGradientSpec;
  stroke?: string;
  strokeWidth?: number;
  strokeDasharray?: string;
  cornerRadius?: number;
  cornerRadii?: [number, number, number, number];
  sides?: number;
  points?: number;
  innerRadiusRatio?: number;
  arrowStart?: boolean;
  arrowEnd?: boolean;
  anchors?: BezierAnchor[];
  closed?: boolean;
  svgPathData?: string;
  svgGroupPaths?: VectorSvgSubPath[];
  text?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number | string;
  textAlign?: 'left' | 'center' | 'right';
  latex?: string;
  qrValue?: string;
  qrEcc?: 'L' | 'M' | 'Q' | 'H';
  qrBgColor?: string;
  imageSrc?: string;
  naturalWidth?: number;
  naturalHeight?: number;
  vaultRef?: VectorVaultRef;
  clipMask?: VectorClippingMask;
  chartSpec?: VectorChartSpec;
}

export interface StudioVectorScene {
  schemaVersion: 1;
  unit: VectorUnit;
  width: number;
  height: number;
  widthMm?: number;
  heightMm?: number;
  bleedMm: number;
  cropMarks: boolean;
  background: VectorBackgroundSpec;
  nodes: VectorNode[];
  groups: VectorGroup[];
  guides: VectorGuideLine[];
  activeTemplateId?: string;
}

export type VectorAlignDirection =
  | 'left'
  | 'center_h'
  | 'right'
  | 'top'
  | 'center_v'
  | 'bottom';

export type VectorDistributeAxis = 'horizontal' | 'vertical';

export interface VectorSmartGuide {
  axis: 'x' | 'y';
  position: number;
  kind: 'edge' | 'center' | 'canvas_center' | 'fold';
}

export interface VectorTemplatePreset {
  id: string;
  title: string;
  formatKey: string;
  category: 'poster' | 'panfleto' | 'trifold' | 'cartaz' | 'carrossel';
  width: number;
  height: number;
  widthMm: number;
  heightMm: number;
  bleedMm: number;
  cropMarks: boolean;
  description: string;
  buildScene: (brandColors?: { primary: string; secondary: string; bg?: string; text?: string }) => StudioVectorScene;
}

export interface VectorDpiIssue {
  nodeId: string;
  nodeName: string;
  effectiveDpi: number;
  requiredDpi: number;
  naturalWidth: number;
  naturalHeight: number;
}

export interface VectorPreflightCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
  nodeId?: string;
}

export interface VectorPreflightReport {
  ok: boolean;
  hasWarnings: boolean;
  bleedActive: boolean;
  lowDpiCount: number;
  edgeProximityCount: number;
  checks: VectorPreflightCheck[];
}

export interface VectorExportOptions {
  format: 'svg' | 'pdf' | 'png';
  dpi?: 150 | 300;
  upscaleLowDpiImages?: boolean;
  includeBleed?: boolean;
  includeCropMarks?: boolean;
  hideGuides?: boolean;
  filename?: string;
}

export interface VectorSceneEngineApi {
  createEmptyScene: (opts?: {
    width?: number;
    height?: number;
    widthMm?: number;
    heightMm?: number;
    unit?: VectorUnit;
    bleedMm?: number;
    cropMarks?: boolean;
  }) => StudioVectorScene;
  createNode: (
    kind: VectorNodeKind,
    overrides?: Partial<VectorNode>
  ) => VectorNode;
  updateNode: (
    scene: StudioVectorScene,
    nodeId: string,
    patch: Partial<VectorNode>
  ) => StudioVectorScene;
  deleteNodes: (scene: StudioVectorScene, nodeIds: string[]) => StudioVectorScene;
  reorderNodes: (
    scene: StudioVectorScene,
    orderedNodeIds: string[]
  ) => StudioVectorScene;
  groupNodes: (
    scene: StudioVectorScene,
    nodeIds: string[],
    groupName?: string
  ) => StudioVectorScene;
  ungroupNodes: (scene: StudioVectorScene, groupId: string) => StudioVectorScene;
  alignNodes: (
    scene: StudioVectorScene,
    nodeIds: string[],
    direction: VectorAlignDirection
  ) => StudioVectorScene;
  distributeNodes: (
    scene: StudioVectorScene,
    nodeIds: string[],
    axis: VectorDistributeAxis
  ) => StudioVectorScene;
  computeSmartGuides: (
    scene: StudioVectorScene,
    movingNodeIds: string[],
    candidateDelta: { dx: number; dy: number },
    tolerancePx?: number
  ) => { snappedDx: number; snappedDy: number; guides: VectorSmartGuide[] };
  addBezierAnchor: (
    anchors: BezierAnchor[],
    anchor: BezierAnchor,
    insertIndex?: number
  ) => BezierAnchor[];
  updateBezierAnchor: (
    anchors: BezierAnchor[],
    index: number,
    patch: Partial<BezierAnchor>
  ) => BezierAnchor[];
  toggleBezierAnchorMode: (
    anchors: BezierAnchor[],
    index: number
  ) => BezierAnchor[];
  computePathBounds: (anchors: BezierAnchor[]) => {
    minX: number;
    minY: number;
    width: number;
    height: number;
  };
  applyClippingMask: (
    scene: StudioVectorScene,
    imageNodeId: string,
    mask: VectorClippingMask | null
  ) => StudioVectorScene;
  importSanitizedSvg: (
    svgText: string,
    options?: { overrideFill?: string; overrideStroke?: string }
  ) => { ok: boolean; node?: VectorNode; error?: string };
  generateChartGroup: (
    spec: VectorChartSpec,
    options?: { x?: number; y?: number; width?: number; height?: number; palette?: string[] }
  ) => VectorNode;
  listTemplates: () => VectorTemplatePreset[];
  applyTemplate: (
    presetId: string,
    brandColors?: { primary: string; secondary: string; bg?: string; text?: string }
  ) => StudioVectorScene;
  inspectSceneDpi: (scene: StudioVectorScene, minDpi?: number) => VectorDpiIssue[];
  runPreflight: (scene: StudioVectorScene, minDpi?: number) => VectorPreflightReport;
}

export interface VectorExporterApi {
  exportVectorSceneToSvg: (
    scene: StudioVectorScene,
    options?: { hideGuides?: boolean; includeBleed?: boolean }
  ) => string;
  exportVectorSceneToPdf: (
    scene: StudioVectorScene,
    options?: VectorExportOptions & { brandOrgSlug?: string }
  ) => Promise<Blob>;
  exportVectorSceneToPng300Dpi: (
    scene: StudioVectorScene,
    options?: VectorExportOptions
  ) => Promise<Blob>;
  generateVectorQrPath: (
    text: string,
    options?: {
      ecc?: 'L' | 'M' | 'Q' | 'H';
      fgColor?: string;
      bgColor?: string;
      sizePx?: number;
    }
  ) => Promise<{
    svg: string;
    pathData: string;
    viewBoxSize: number;
  }>;
}

// ============================================================================
// 3. EDITOR DE VÍDEOS NLE + PONTE FFMPEG (1E <-> 1F)
// ============================================================================

export type VideoEasing = 'linear' | 'ease-in-out';

export type VideoAnimationPreset =
  | 'none'
  | 'fade'
  | 'slide'
  | 'zoom'
  | 'pop'
  | 'typewriter'
  | 'ken_burns';

export type VideoTransitionKind = 'crossfade' | 'dip_black' | 'slide' | 'zoom';

export type VideoAudioTrackRole = 'voice' | 'music' | 'sfx';

export interface VideoKeyframe {
  id: string;
  timeSec: number;
  x?: number;
  y?: number;
  scale?: number;
  opacity?: number;
  rotation?: number;
  easing?: VideoEasing;
}

export interface VideoTransitionItem {
  id: string;
  betweenClipIds: [string, string];
  kind: VideoTransitionKind;
  durationSec: number;
}

export interface VideoChromaKeyConfig {
  enabled: boolean;
  keyColorHex: string;
  threshold: number; // 0..1
  smoothness: number; // 0..1
  spillSuppression: number; // 0..1
}

export interface VideoOverlayClipItem {
  id: string;
  track: 'V2';
  kind: 'image' | 'slide' | 'video' | 'math';
  label: string;
  sourceKind: 'edge_drive' | 'local_file' | 'studio_slide' | 'latex_math';
  relativePath?: string;
  streamUrl?: string;
  streamExpiresAt?: number;
  localFilePath?: string;
  localObjectUrl?: string;
  dataUrl?: string;
  latex?: string;
  startSec: number;
  durationSec: number;
  trimInSec?: number;
  trimOutSec?: number;
  x: number; // 0..1 normalized center
  y: number; // 0..1 normalized center
  scale: number; // 0.1..4
  rotation: number; // degrees
  opacity: number; // 0..1
  animationIn?: VideoAnimationPreset;
  animationOut?: VideoAnimationPreset;
  keyframes?: VideoKeyframe[];
  chromaKey?: VideoChromaKeyConfig;
  pipMode?: 'free' | 'pip_corner' | 'split_left' | 'split_right';
}

export interface VideoTextOverlayItem {
  id: string;
  track: 'T1';
  kind: 'text' | 'lower_third' | 'math' | 'capcut_caption';
  text: string;
  latex?: string;
  subtitle?: string;
  startSec: number;
  durationSec: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  color?: string;
  bgColor?: string;
  fontSize?: number;
  animationIn?: VideoAnimationPreset;
  animationOut?: VideoAnimationPreset;
  keyframes?: VideoKeyframe[];
}

export interface VideoTimelineMarker {
  id: string;
  timeSec: number;
  label: string;
  color?: string;
}

export interface VideoAutoDuckingConfig {
  enabled: boolean;
  reductionDb: number; // default -10
  rampMs: number; // default 150
}

export interface VideoFreezeFrameItem {
  id: string;
  clipId: string;
  atSec: number;
  holdSec: number;
}

export interface VideoNleTrackState {
  muted?: boolean;
  hidden?: boolean;
  locked?: boolean;
}

export type VideoNleTrackKey = 'V2' | 'V1' | 'T1' | 'A1' | 'A2';

export interface VideoAudioTrackNleItem extends VideoAudioTrackItem {
  role?: VideoAudioTrackRole;
  pendingEdgeSync?: boolean;
  pendingJobId?: string;
}

export interface VideoCapCutWordTiming {
  word: string;
  startSec: number;
  endSec: number;
}

export interface StudioVideoNleTimelinePayload {
  version: 1 | 2;
  fps: 30 | 60;
  aspectRatio: VideoAspectPreset;
  width: number;
  height: number;
  clips: VideoClipItem[];
  audioTracks: VideoAudioTrackNleItem[];
  subtitles: VideoSubtitleCue[];
  updatedAt: string;
  overlayClips?: VideoOverlayClipItem[];
  textOverlays?: VideoTextOverlayItem[];
  transitions?: VideoTransitionItem[];
  markers?: VideoTimelineMarker[];
  autoDucking?: VideoAutoDuckingConfig;
  bgBlurFill?: boolean;
  freezeFrames?: VideoFreezeFrameItem[];
  trackStates?: Partial<Record<VideoNleTrackKey, VideoNleTrackState>>;
}

export interface FfmpegNleExportInput {
  suggestedFilename?: string;
  width: number;
  height: number;
  fps?: 30 | 60;
  bgBlurFill?: boolean;
  autoDucking?: VideoAutoDuckingConfig;
  clips: Array<{
    id?: string;
    label: string;
    localFilePath?: string;
    streamUrl?: string;
    trimInSec: number;
    trimOutSec: number;
    volume?: number;
    speed?: number;
    filterPreset?: VideoFilterPreset;
    brightness?: number;
    contrast?: number;
    saturation?: number;
    chromaKey?: VideoChromaKeyConfig;
  }>;
  overlays?: Array<{
    id: string;
    kind: 'image' | 'slide' | 'video' | 'math';
    localFilePath?: string;
    streamUrl?: string;
    startSec: number;
    durationSec: number;
    trimInSec?: number;
    trimOutSec?: number;
    x: number;
    y: number;
    scale: number;
    rotation?: number;
    opacity: number;
    chromaKey?: VideoChromaKeyConfig;
  }>;
  textOverlays?: Array<{
    id: string;
    kind: 'text' | 'lower_third' | 'math' | 'capcut_caption';
    text: string;
    subtitle?: string;
    startSec: number;
    durationSec: number;
    x: number;
    y: number;
    fontSize?: number;
    color?: string;
    bgColor?: string;
  }>;
  transitions?: VideoTransitionItem[];
  audioTracks?: Array<{
    label: string;
    role?: VideoAudioTrackRole;
    localFilePath?: string;
    streamUrl?: string;
    startSec?: number;
    trimInSec: number;
    trimOutSec: number;
    volume?: number;
  }>;
  subtitles?: Array<{
    startSec: number;
    endSec: number;
    text: string;
  }>;
  styledSubtitles?: {
    enabled: boolean;
    highlightColor?: string;
    fontSize?: number;
  };
}

export interface EvaluatedTransformState {
  x: number;
  y: number;
  scale: number;
  opacity: number;
  rotation: number;
}

export interface VideoNleEngineApi {
  evaluateKeyframesAtTime: (
    base: EvaluatedTransformState,
    keyframes: VideoKeyframe[] | undefined,
    localTimeSec: number
  ) => EvaluatedTransformState;
  evaluateAnimationTransform: (
    state: EvaluatedTransformState,
    animationIn: VideoAnimationPreset | undefined,
    animationOut: VideoAnimationPreset | undefined,
    localTimeSec: number,
    durationSec: number
  ) => EvaluatedTransformState & { textRevealRatio: number };
  computeAutoDuckingGain: (
    timeSec: number,
    audioTracks: VideoAudioTrackNleItem[],
    config?: VideoAutoDuckingConfig
  ) => number;
  interpolateCapCutWords: (cue: VideoSubtitleCue) => VideoCapCutWordTiming[];
  buildFreezeFrameOverlay: (
    clipId: string,
    atSec: number,
    holdSec?: number
  ) => VideoFreezeFrameItem;
  resolveActiveTransitionAtTime: (
    transitions: VideoTransitionItem[] | undefined,
    clips: VideoClipItem[],
    timeSec: number
  ) => {
    transition: VideoTransitionItem;
    fromClip: VideoClipItem;
    toClip: VideoClipItem;
    progress: number;
  } | null;
  validateV2OverlayAllowed: (
    kind: VideoOverlayClipItem['kind'],
    opts: { isSimple: boolean; isDesktopApp: boolean; isMobileViewport: boolean }
  ) => { allowed: boolean; reason?: string; forceProxy480p?: boolean };
  applyChromaKeyWebGlOr2D: (
    source: CanvasImageSource,
    targetCanvas: HTMLCanvasElement,
    width: number,
    height: number,
    config: VideoChromaKeyConfig
  ) => boolean;
}

export interface VideoStageCallbacks {
  onUpdateOverlay: (overlayId: string, patch: Partial<VideoOverlayClipItem>) => void;
  onUpdateTextOverlay: (textId: string, patch: Partial<VideoTextOverlayItem>) => void;
  onAddKeyframeAtPlayhead: (targetType: 'overlay' | 'text', targetId: string, timeSec: number) => void;
  onSelectTarget: (target: { type: 'overlay' | 'text' | 'clip'; id: string } | null) => void;
}

export interface VideoVoiceRecorderCallbacks {
  onVoiceTrackRecorded: (input: {
    blob: Blob;
    durationSec: number;
    startSec: number;
    mimeType: string;
    label: string;
  }) => Promise<void>;
  onImportProjectSlide: (input: {
    slideId: string;
    slideTitle: string;
    pngBytes: Uint8Array;
    width: number;
    height: number;
  }) => Promise<void>;
  onStageTempMedia?: (input: {
    filename: string;
    bytes: Uint8Array;
    mimeType: string;
  }) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
}

export type {
  VideoAspectPreset,
  VideoAudioTrackItem,
  VideoClipItem,
  VideoExportCapabilityReport,
  VideoFilterPreset,
  VideoSubtitleCue,
};
