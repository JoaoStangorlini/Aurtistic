// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  DEFAULT_VIDEO_FILTERS,
  MAX_VIDEO_UPLOAD_BYTES,
  VIDEO_ASPECT_DIMENSIONS,
  VideoPlayheadStore,
  VideoTicketRenewalController,
  buildCssFilterFromVideoConfig,
  computeTimelineTotalDuration,
  detectVideoExportCapabilities,
  exportVideoWithMediaRecorderWebM,
  exportVideoWithWebCodecsMp4,
  formatTimecode,
  getClipTimelineDurationSec,
  parseVideoTimelinePayload,
  resolveActiveClipAtTime,
  resolveSubtitleAtTime,
  saveOrShareExportedVideoBlob,
  splitVideoClipAtTime,
  stripEphemeralVideoUrls,
  validateClipTrimRange,
  validateVideoUploadFile,
  type StudioVideoTimelinePayload,
  type VideoAspectPreset,
  type VideoAudioTrackItem,
  type VideoClipItem,
  type VideoExportCapabilityReport,
  type VideoFilterPreset,
  type VideoSubtitleCue,
} from '../lib/video-editor-engine';
import { ORG_DRIVE_PATHS } from '../lib/org-drive-paths';
import { useStudioHostAdapter } from '../host-adapter';
import {
  drainStudioVoiceBinaryQueue,
  loadStudioRecoverySnapshot,
  rehydrateVoiceJobBlob,
  saveStudioRecoverySnapshot,
} from '../lib/studio-local-recovery';
import { buildFfmpegNleExportInput, normalizeNleTimelinePayload, videoNleEngine } from '../lib/video-nle-engine';
import type {
  StudioVideoNleTimelinePayload,
  VideoAudioTrackNleItem,
  VideoNleTrackKey,
  VideoOverlayClipItem,
  VideoStageCallbacks,
  VideoVoiceRecorderCallbacks,
} from '../types/studio-suite-contracts';

const StudioVideoTimelineNle = dynamic(
  () => import('./StudioVideoTimelineNle').then((m) => m.StudioVideoTimelineNle),
  { ssr: false }
);

const StudioVideoInteractiveStage = dynamic(
  () => import('./StudioVideoInteractiveStage').then((m) => m.StudioVideoInteractiveStage),
  { ssr: false }
);

const StudioVideoVoiceAndAssets = dynamic(
  () => import('./StudioVideoVoiceAndAssets').then((m) => m.StudioVideoVoiceAndAssets),
  { ssr: false }
);
import type { OrgDriveFileItem } from '../lib/org-drive-tree';
import type { StudioProject } from '../types/studio-projects';
import { useStudioMode } from './StudioModeContext';
import { StudioVideoTranscriptionPanel } from './StudioVideoTranscriptionPanel';
import { extractGlossaryTermsFromMethodology } from '../lib/ptbr-scientific-diff';
import {
  PreviewQualityController,
  VideoResourceTracker,
  clearVideoProxyCache,
  generateVideoProxyOnDemand,
  getVideoCacheStats,
  getVideoProxyCache,
  readVideoElementPlaybackQuality,
  type VideoPreviewQualityTier,
  type VideoProxyQuality,
} from '../lib/video-cache';
import { StudioEngineErrorBoundary } from './StudioEngineErrorBoundary';

export interface StudioVideoWorkbenchProps {
  project: StudioProject;
  currentUserId?: string;
  roteiroMarkdown?: string;
  recoveredTimelineOverride?: { payload: unknown; updatedAt: number } | null;
  onProjectPatched?: (project: StudioProject) => void;
  onRefresh?: () => Promise<void>;
  onFinishInProject?: () => void;
}

type VideoMobileTab = 'preview' | 'clips' | 'audio' | 'subtitles' | 'export';

const FILTER_PRESET_LABELS: Array<{ id: VideoFilterPreset; label: string }> = [
  { id: 'none', label: 'Original' },
  { id: 'vivid', label: 'Vívido' },
  { id: 'warm', label: 'Quente' },
  { id: 'cool', label: 'Frio' },
  { id: 'documentary', label: 'Doc' },
  { id: 'noir', label: 'P&B' },
];

function formatMb(bytes: number): string {
  return `${(Math.max(0, bytes) / (1024 * 1024)).toFixed(1)} MB`;
}

async function probeLocalVideoDuration(objectUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    const done = (dur: number) => {
      v.removeAttribute('src');
      v.load();
      resolve(Number.isFinite(dur) && dur > 0 ? dur : 10);
    };
    const timer = setTimeout(() => done(10), 4000);
    v.onloadedmetadata = () => {
      clearTimeout(timer);
      done(v.duration);
    };
    v.onerror = () => {
      clearTimeout(timer);
      done(10);
    };
    v.src = objectUrl;
  });
}

async function probeLocalAudioDuration(objectUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const a = document.createElement('audio');
    a.preload = 'metadata';
    const done = (dur: number) => {
      a.removeAttribute('src');
      a.load();
      resolve(Number.isFinite(dur) && dur > 0 ? dur : 30);
    };
    const timer = setTimeout(() => done(30), 4000);
    a.onloadedmetadata = () => {
      clearTimeout(timer);
      done(a.duration);
    };
    a.onerror = () => {
      clearTimeout(timer);
      done(30);
    };
    a.src = objectUrl;
  });
}

export function StudioVideoWorkbench({
  project,
  currentUserId,
  roteiroMarkdown = '',
  recoveredTimelineOverride = null,
  onProjectPatched,
  onRefresh,
  onFinishInProject,
}: StudioVideoWorkbenchProps) {
  const adapter = useStudioHostAdapter();
  const { isSimple } = useStudioMode();
  const [mobileBannerDismissed, setMobileBannerDismissed] = useState(false);
  const glossaryTerms = useMemo(
    () => extractGlossaryTermsFromMethodology(project.methodology_json),
    [project.methodology_json]
  );
  const isLockedApproved = project.phase === 'aprovado' || Boolean(project.final_approved_at);

  // Store 60 FPS e controle de ticket 100% isolados fora do StudioContext
  const [playheadStoreInstance] = useState(() => new VideoPlayheadStore());
  const playheadStoreRef = useRef<VideoPlayheadStore>(playheadStoreInstance);
  const [ticketCtrlInstance] = useState(() => new VideoTicketRenewalController());
  const ticketCtrlRef = useRef<VideoTicketRenewalController>(ticketCtrlInstance);

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const bgAudioElRef = useRef<HTMLAudioElement | null>(null);
  const progressFillRef = useRef<HTMLDivElement | null>(null);
  const playheadThumbRef = useRef<HTMLDivElement | null>(null);
  const timecodeRef = useRef<HTMLSpanElement | null>(null);
  const subtitleOverlayRef = useRef<HTMLDivElement | null>(null);
  const scrubTrackRef = useRef<HTMLDivElement | null>(null);

  const [timeline, setTimeline] = useState<StudioVideoTimelinePayload>(() =>
    parseVideoTimelinePayload(recoveredTimelineOverride?.payload ?? project.video_timeline_payload)
  );
  const [serverVersion, setServerVersion] = useState<number>(
    Number(project.video_timeline_version ?? 1)
  );
  const [selectedClipId, setSelectedClipId] = useState<string | null>(
    () => timeline.clips[0]?.id || null
  );
  const [activeClipId, setActiveClipId] = useState<string | null>(
    () => timeline.clips[0]?.id || null
  );
  const [isPlayingUi, setIsPlayingUi] = useState(false);

  const [mobileTab, setMobileTab] = useState<VideoMobileTab>('preview');
  const [inspectorTab, setInspectorTab] = useState<'clips' | 'audio' | 'subtitles' | 'export'>(
    'clips'
  );

  // Capacidades & Export
  const [capabilities, setCapabilities] = useState<VideoExportCapabilityReport | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportLabel, setExportLabel] = useState<string | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  // Upload Chunked 250 MB & Drive
  const [uploadState, setUploadState] = useState<{
    active: boolean;
    percent: number;
    phase: string;
    fileName?: string;
  }>({ active: false, percent: 0, phase: '' });
  const uploadAbortRef = useRef<AbortController | null>(null);

  const [rawDriveVideos, setRawDriveVideos] = useState<OrgDriveFileItem[]>([]);
  const [musicBankFiles, setMusicBankFiles] = useState<OrgDriveFileItem[]>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [edgeOffline, setEdgeOffline] = useState(false);

  // Legenda rápida
  const [newSubText, setNewSubText] = useState('');
  const [newSubDuration, setNewSubDuration] = useState(3);

  // Autosave & Recovery cifrado
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty' | 'conflict' | 'error'>(
    recoveredTimelineOverride ? 'dirty' : 'saved'
  );
  const [conflictVersion, setConflictVersion] = useState<number | null>(null);
  const [recoveryCandidate, setRecoveryCandidate] = useState<{
    payload: StudioVideoTimelinePayload;
    updatedAt: number;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const timelineRef = useRef(timeline);
  const activeClipIdRef = useRef(activeClipId);
  const serverVersionRef = useRef(serverVersion);
  useEffect(() => {
    timelineRef.current = timeline;
    activeClipIdRef.current = activeClipId;
    serverVersionRef.current = serverVersion;
  }, [timeline, activeClipId, serverVersion]);
  const pendingResumeSeekRef = useRef<{ clipId: string; localTimeSec: number; autoPlay: boolean } | null>(
    null
  );
  const resourceTrackerRef = useRef<VideoResourceTracker>(new VideoResourceTracker());
  const previewQualityCtrlRef = useRef<PreviewQualityController>(new PreviewQualityController());
  const lastQualitySampleMsRef = useRef<number>(0);
  const pendingAutoProxyRef = useRef<{ clipId: string; quality: VideoProxyQuality } | null>(null);

  const [previewTier, setPreviewTier] = useState<VideoPreviewQualityTier>('original');
  const [previewQualityMode, setPreviewQualityMode] = useState<'auto' | 'manual'>('auto');
  const [proxyUrlsByClipId, setProxyUrlsByClipId] = useState<
    Record<string, { quality: VideoProxyQuality; url: string }>
  >({});
  const [proxyGenerating, setProxyGenerating] = useState(false);
  const [cacheUsageLabel, setCacheUsageLabel] = useState<string | null>(null);
  const [previewResetKey, setPreviewResetKey] = useState(0);
  const [selectedNleTarget, setSelectedNleTarget] = useState<{
    track: VideoNleTrackKey;
    id: string;
  } | null>(null);
  const drainingVoiceRef = useRef(false);

  const nleTimeline = useMemo<StudioVideoNleTimelinePayload>(
    () => normalizeNleTimelinePayload(timeline),
    [timeline]
  );

  const stagePlayheadAdapter = useMemo(
    () => ({
      subscribe: (listener: (timeSec: number) => void) =>
        playheadStoreRef.current.subscribe(() =>
          listener(playheadStoreRef.current.getSnapshot().currentTimeSec)
        ),
      getTime: () => playheadStoreRef.current.getSnapshot().currentTimeSec,
    }),
    []
  );

  const timelinePlayheadAdapter = useMemo(
    () => ({
      subscribe: (listener: (timeSec: number) => void) =>
        playheadStoreRef.current.subscribe(() =>
          listener(playheadStoreRef.current.getSnapshot().currentTimeSec)
        ),
      getTime: () => playheadStoreRef.current.getSnapshot().currentTimeSec,
      setTime: (sec: number) => {
        playheadStoreRef.current.setPlayhead(sec);
      },
    }),
    []
  );

  const hasTimelineAudio = useMemo(
    () =>
      timeline.audioTracks.some((a) => a.volume > 0) ||
      timeline.clips.some((c) => c.volume > 0),
    [timeline.audioTracks, timeline.clips]
  );

  const preferWebmForAudio = Boolean(
    capabilities?.h264Supported &&
      !capabilities?.aacAudioSupported &&
      !capabilities?.electronFfmpegAvailable &&
      capabilities?.mediaRecorderWebmSupported &&
      hasTimelineAudio
  );

  const totalDurationSec = useMemo(
    () => computeTimelineTotalDuration(timeline.clips),
    [timeline.clips]
  );

  const selectedClip = useMemo(
    () => timeline.clips.find((c) => c.id === selectedClipId) || timeline.clips[0] || null,
    [timeline.clips, selectedClipId]
  );

  const activeClip = useMemo(
    () => timeline.clips.find((c) => c.id === activeClipId) || timeline.clips[0] || null,
    [timeline.clips, activeClipId]
  );

  const refreshCacheStatsLabel = useCallback(async () => {
    const stats = await getVideoCacheStats();
    setCacheUsageLabel(`${formatMb(stats.totalBytes)} / 150 MB (${stats.entryCount})`);
  }, []);

  const ensureProxyForClip = useCallback(
    async (clip: VideoClipItem, quality: VideoProxyQuality) => {
      const sourceUrl = clip.localObjectUrl || clip.streamUrl;
      if (!sourceUrl || proxyGenerating) return;
      setProxyGenerating(true);
      try {
        const res = await generateVideoProxyOnDemand({
          clipKey: clip.relativePath || clip.id,
          sourceUrl,
          quality,
          tracker: resourceTrackerRef.current,
        });
        if (res.ok && res.objectUrl) {
          setProxyUrlsByClipId((prev) => {
            const old = prev[clip.id];
            if (old?.url && old.url !== res.objectUrl) {
              resourceTrackerRef.current.revokeObjectUrl(old.url);
            }
            return {
              ...prev,
              [clip.id]: { quality, url: res.objectUrl! },
            };
          });
          await refreshCacheStatsLabel();
        }
      } finally {
        setProxyGenerating(false);
      }
    },
    [proxyGenerating, refreshCacheStatsLabel]
  );

  // Limpa ObjectURLs, VideoFrames, ImageBitmaps e Workers ao desmontar
  useEffect(() => {
    const tracker = resourceTrackerRef.current;
    void refreshCacheStatsLabel();
    return () => {
      playheadStoreRef.current?.stopRafLoop();
      tracker.disposeAll();
    };
  }, [refreshCacheStatsLabel]);

  // Vincula refs DOM ao store 60 FPS (re-sincroniza ao trocar aba mobile, modo ou clipe)
  useEffect(() => {
    playheadStoreRef.current?.bindDomRefs({
      progressFillEl: progressFillRef.current,
      playheadThumbEl: playheadThumbRef.current,
      timecodeEl: timecodeRef.current,
      subtitleOverlayEl: subtitleOverlayRef.current,
    });
  }, [mobileTab, isSimple, activeClipId, timeline.clips.length]);

  useEffect(() => {
    playheadStoreRef.current?.setDuration(totalDurationSec);
  }, [totalDurationSec]);

  // Check prévio de WebCodecs / OPFS / FFmpeg antes de editar (V3-Q11/V3-Q12)
  useEffect(() => {
    let active = true;
    void detectVideoExportCapabilities().then((report) => {
      if (active) setCapabilities(report);
    });
    return () => {
      active = false;
    };
  }, []);

  // Verifica snapshot local cifrado ao montar (ignora se já veio hidratado via ErrorBoundary)
  useEffect(() => {
    if (!currentUserId || recoveredTimelineOverride) return;
    let active = true;
    void loadStudioRecoverySnapshot<StudioVideoTimelinePayload>({
      userId: currentUserId,
      projectId: project.id,
      kind: 'video_timeline',
    }).then((snap) => {
      if (!active || !snap?.payload) return;
      const serverTs = Date.parse(project.updated_at || '') || 0;
      if (snap.updatedAt > serverTs + 1500 && Array.isArray(snap.payload.clips)) {
        setRecoveryCandidate({
          payload: parseVideoTimelinePayload(snap.payload),
          updatedAt: snap.updatedAt,
        });
      }
    });
    return () => {
      active = false;
    };
  }, [currentUserId, project.id, project.updated_at, recoveredTimelineOverride]);

  // Carrega vídeos brutos + Banco de Músicas & Áudio do Drive da Organização
  const loadDriveAssets = useCallback(async () => {
    if (!project.organization_id) return;
    setDriveLoading(true);
    try {
      const [rawRes, musicRes] = await Promise.all([
        adapter.vault.listDriveTree({
          organizationId: project.organization_id,
          folderPath: ORG_DRIVE_PATHS.COMM_VIDEOS_RAW,
        }),
        adapter.vault.listDriveTree({
          organizationId: project.organization_id,
          folderPath: ORG_DRIVE_PATHS.COMM_MUSIC_AUDIO_BANK,
        }),
      ]);

      if (rawRes.ok) {
        setEdgeOffline(rawRes.edgeOffline);
        setRawDriveVideos(
          rawRes.files.filter(
            (f) => f.kind === 'video' || /\.(mp4|mov|webm|mkv|m4v)$/i.test(f.name)
          )
        );
      }
      if (musicRes.ok) {
        setEdgeOffline((prev) => prev || musicRes.edgeOffline);
        setMusicBankFiles(
          musicRes.files.filter(
            (f) => f.kind === 'audio' || /\.(mp3|wav|m4a|ogg|aac|flac)$/i.test(f.name)
          )
        );
      }
    } finally {
      setDriveLoading(false);
    }
  }, [project.organization_id]);

  useEffect(() => {
    void loadDriveAssets();
  }, [loadDriveAssets]);

  // Registra tickets iniciais e faz renovação silenciosa periódica (V3-Q2)
  useEffect(() => {
    const ctrl = ticketCtrlRef.current;
    if (!ctrl) return;
    for (const c of timeline.clips) {
      if (c.streamUrl) ctrl.registerActive(c.id, c.streamUrl, c.streamExpiresAt);
    }
    for (const a of timeline.audioTracks) {
      if (a.streamUrl) ctrl.registerActive(a.id, a.streamUrl, a.streamExpiresAt);
    }
  }, [timeline.clips, timeline.audioTracks]);

  const refreshMediaTicketsSilently = useCallback(async () => {
    if (!project.organization_id) return;
    const tl = timelineRef.current;
    const paths = [
      ...tl.clips.map((c) => c.relativePath).filter((p): p is string => Boolean(p)),
      ...tl.audioTracks.map((a) => a.relativePath).filter((p): p is string => Boolean(p)),
    ];
    if (!paths.length) return;
    const res = await adapter.projects.issueMediaSession({
      organizationId: project.organization_id,
      clipPaths: paths,
    });
    if (!res.ok || !res.refreshedStreams) return;
    const ctrl = ticketCtrlRef.current;
    if (!ctrl) return;
    for (const c of tl.clips) {
      if (c.relativePath && res.refreshedStreams[c.relativePath]) {
        const refreshed = res.refreshedStreams[c.relativePath];
        ctrl.stageRefreshed(c.id, refreshed.streamUrl, refreshed.expiresAt);
      }
    }
    for (const a of tl.audioTracks) {
      if (a.relativePath && res.refreshedStreams[a.relativePath]) {
        const refreshed = res.refreshedStreams[a.relativePath];
        ctrl.stageRefreshed(a.id, refreshed.streamUrl, refreshed.expiresAt);
      }
    }
  }, [project.organization_id]);

  useEffect(() => {
    // Renova silenciosamente em background quando volta para a aba ou a cada 30 min
    const timer = setInterval(() => {
      void refreshMediaTicketsSilently();
    }, 30 * 60 * 1000);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void refreshMediaTicketsSilently();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [refreshMediaTicketsSilently]);

  // Hidrata streams faltantes de clipes salvos no Postgres ao abrir
  useEffect(() => {
    const missing = timeline.clips.some((c) => c.relativePath && !c.streamUrl) ||
      timeline.audioTracks.some((a) => a.relativePath && !a.streamUrl);
    if (!missing || !project.organization_id) return;

    const paths = [
      ...timeline.clips.map((c) => c.relativePath).filter((p): p is string => Boolean(p)),
      ...timeline.audioTracks.map((a) => a.relativePath).filter((p): p is string => Boolean(p)),
    ];
    if (!paths.length) return;

    void adapter.projects.issueMediaSession({
      organizationId: project.organization_id,
      clipPaths: paths,
    }).then((res) => {
      if (!res.ok || !res.refreshedStreams) return;
      const streams = res.refreshedStreams;
      setTimeline((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.relativePath && streams[c.relativePath]
            ? {
                ...c,
                streamUrl: streams[c.relativePath].streamUrl,
                streamExpiresAt: streams[c.relativePath].expiresAt,
              }
            : c
        ),
        audioTracks: prev.audioTracks.map((a) =>
          a.relativePath && streams[a.relativePath]
            ? {
                ...a,
                streamUrl: streams[a.relativePath].streamUrl,
                streamExpiresAt: streams[a.relativePath].expiresAt,
              }
            : a
        ),
      }));
    });
  }, [project.organization_id, timeline.clips, timeline.audioTracks]);

  // Autosave: < 300ms local cifrado + ~2s Postgres
  const persistToPostgres = useCallback(
    async (payloadToSave: StudioVideoTimelinePayload, forceOverwrite = false) => {
      if (isLockedApproved) return;
      setSaveState('saving');
      const cleanPayload = stripEphemeralVideoUrls(payloadToSave);
      if (!project.organization_id) {
        setSaveState('saved');
        onProjectPatched?.({
          ...project,
          video_timeline_payload: cleanPayload as unknown as Record<string, unknown>,
        });
        return;
      }
      const res = await adapter.projects.saveVideoTimeline({
        projectId: project.id,
        expectedVideoVersion: serverVersionRef.current,
        timelinePayload: cleanPayload as unknown as Record<string, unknown>,
        forceOverwrite,
      });

      if (res.ok && res.videoTimelineVersion) {
        serverVersionRef.current = res.videoTimelineVersion;
        setServerVersion(res.videoTimelineVersion);
        setConflictVersion(null);
        setSaveState('saved');
        onProjectPatched?.({
          ...project,
          video_timeline_payload: cleanPayload as unknown as Record<string, unknown>,
          video_timeline_version: res.videoTimelineVersion,
        });
      } else if (res.status === 409) {
        setConflictVersion(res.videoTimelineVersion ?? null);
        setSaveState('conflict');
      } else if (res.status === 423) {
        setSaveState('error');
        setErrorMsg(
          isSimple
            ? 'Este material já foi aprovado e está protegido contra edições.'
            : res.error || 'Projeto aprovado está travado (P7-A).'
        );
      } else {
        setSaveState('error');
      }
    },
    [isLockedApproved, isSimple, onProjectPatched, project]
  );

  const commitTimelineChange = useCallback(
    (updater: (prev: StudioVideoTimelinePayload) => StudioVideoTimelinePayload) => {
      if (isLockedApproved) {
        setErrorMsg(
          isSimple
            ? 'Material aprovado está protegido. Crie uma adaptação para continuar editando.'
            : 'Projeto aprovado está travado (P7-A). Crie um formato derivado para editar.'
        );
        return;
      }
      setTimeline((prev) => {
        const next = {
          ...updater(prev),
          updatedAt: new Date().toISOString(),
        };
        setSaveState('dirty');
        return next;
      });
    },
    [isLockedApproved, isSimple]
  );

  const localSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pgSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (saveState !== 'dirty') return;
    if (localSaveTimerRef.current) clearTimeout(localSaveTimerRef.current);
    if (pgSaveTimerRef.current) clearTimeout(pgSaveTimerRef.current);

    const snapshotPayload = stripEphemeralVideoUrls(timeline);
    localSaveTimerRef.current = setTimeout(() => {
      if (currentUserId) {
        void saveStudioRecoverySnapshot({
          userId: currentUserId,
          projectId: project.id,
          kind: 'video_timeline',
          baseVersion: serverVersionRef.current,
          payload: snapshotPayload,
        });
      }
    }, 220);

    pgSaveTimerRef.current = setTimeout(() => {
      void persistToPostgres(snapshotPayload, false);
    }, 1800);

    return () => {
      if (localSaveTimerRef.current) clearTimeout(localSaveTimerRef.current);
      if (pgSaveTimerRef.current) clearTimeout(pgSaveTimerRef.current);
    };
  }, [saveState, timeline, currentUserId, project.id, persistToPostgres]);

  // Sincroniza áudio de fundo com play/pause/seek
  const syncBackgroundAudio = useCallback((timelineSec: number, shouldPlay: boolean) => {
    const audioEl = bgAudioElRef.current;
    const track = timelineRef.current.audioTracks[0];
    if (!audioEl || !track) return;

    const src = track.localObjectUrl || track.streamUrl || '';
    if (src && audioEl.getAttribute('data-track-id') !== track.id) {
      audioEl.setAttribute('data-track-id', track.id);
      audioEl.src = src;
    }
    audioEl.volume = Math.min(1, Math.max(0, track.volume));

    const trackLocalTime = Math.max(
      track.trimInSec,
      Math.min(track.trimOutSec, track.trimInSec + Math.max(0, timelineSec - track.startSec))
    );
    if (Math.abs(audioEl.currentTime - trackLocalTime) > 0.35) {
      audioEl.currentTime = trackLocalTime;
    }

    const insideTrackWindow =
      timelineSec >= track.startSec &&
      timelineSec <= track.startSec + (track.trimOutSec - track.trimInSec);

    if (shouldPlay && insideTrackWindow) {
      if (audioEl.paused) void audioEl.play().catch(() => {});
    } else if (!audioEl.paused) {
      audioEl.pause();
    }
  }, []);

  // Seek na timeline sem re-renders no StudioContext
  const seekTimelineTo = useCallback(
    (targetTimelineSec: number, autoPlayIfPaused = false) => {
      const store = playheadStoreRef.current;
      const videoEl = videoElRef.current;
      const tl = timelineRef.current;
      const clamped = Math.max(0, Math.min(targetTimelineSec, computeTimelineTotalDuration(tl.clips)));
      const resolved = resolveActiveClipAtTime(tl.clips, clamped);

      if (!resolved) {
        store?.setPlayhead(0, { activeClipId: null, activeSubtitleText: '', forceNotify: true });
        return;
      }

      const cue = resolveSubtitleAtTime(tl.subtitles, clamped);
      store?.setPlayhead(clamped, {
        activeClipId: resolved.clip.id,
        activeSubtitleText: cue?.text || '',
        forceNotify: true,
      });

      if (resolved.clip.id !== activeClipIdRef.current) {
        pendingResumeSeekRef.current = {
          clipId: resolved.clip.id,
          localTimeSec: resolved.localClipTimeSec,
          autoPlay: autoPlayIfPaused || Boolean(store?.getSnapshot().isPlaying),
        };
        setActiveClipId(resolved.clip.id);
      } else if (videoEl) {
        videoEl.playbackRate = resolved.clip.speed;
        videoEl.volume = resolved.clip.volume;
        if (Math.abs(videoEl.currentTime - resolved.localClipTimeSec) > 0.04) {
          videoEl.currentTime = resolved.localClipTimeSec;
        }
      }
      syncBackgroundAudio(clamped, Boolean(store?.getSnapshot().isPlaying));
    },
    [syncBackgroundAudio]
  );

  // Loop 60 FPS via rAF
  const startPlaybackLoop = useCallback(() => {
    const store = playheadStoreRef.current;
    if (!store) return;
    store.setPlaying(true);
    setIsPlayingUi(true);

    store.startRafLoop(() => {
      const tl = timelineRef.current;
      const videoEl = videoElRef.current;
      if (!videoEl || !tl.clips.length) {
        store.setPlaying(false);
        setIsPlayingUi(false);
        return;
      }

      const currentId = activeClipIdRef.current || tl.clips[0]?.id;
      const idx = tl.clips.findIndex((c) => c.id === currentId);
      if (idx < 0) {
        store.setPlaying(false);
        setIsPlayingUi(false);
        return;
      }

      const clip = tl.clips[idx];
      let clipOffsetOnTimeline = 0;
      for (let i = 0; i < idx; i++) {
        clipOffsetOnTimeline += getClipTimelineDurationSec(tl.clips[i]);
      }

      const localPos = videoEl.currentTime;
      const globalSec =
        clipOffsetOnTimeline + Math.max(0, localPos - clip.trimInSec) / Math.max(0.25, clip.speed);

      const cue = resolveSubtitleAtTime(tl.subtitles, globalSec);
      store.setPlayhead(globalSec, {
        activeClipId: clip.id,
        activeSubtitleText: cue?.text || '',
      });

      // Monitoramento de dropped frames (~1.5s) para rebaixamento automático (M9)
      const nowMs = performance.now();
      if (nowMs - lastQualitySampleMsRef.current >= 1500) {
        lastQualitySampleMsRef.current = nowMs;
        const qualitySample = readVideoElementPlaybackQuality(videoEl);
        if (qualitySample) {
          const evalRes = previewQualityCtrlRef.current.samplePlaybackQuality({
            totalFrames: qualitySample.totalFrames,
            droppedFrames: qualitySample.droppedFrames,
            nowMs: Date.now(),
          });
          if (evalRes.downgraded) {
            setPreviewTier(evalRes.toTier);
            setNotice(
              isSimple
                ? 'Qualidade da prévia ajustada automaticamente para evitar travamentos.'
                : evalRes.reason || `Preview rebaixado para ${evalRes.toTier} por dropped frames.`
            );
            const targetProxy: VideoProxyQuality = evalRes.toTier === '480p' ? '480p' : '720p';
            const clipKey = clip.relativePath || clip.id;
            // Durante playback ativo não concorre com transcodificação pesada: apenas consulta cache LRU
            void getVideoProxyCache(clipKey, targetProxy).then((hit) => {
              if (hit) {
                const url = resourceTrackerRef.current.createObjectUrl(hit.blob);
                setProxyUrlsByClipId((prev) => {
                  const old = prev[clip.id];
                  if (old?.url && old.url !== url) {
                    resourceTrackerRef.current.revokeObjectUrl(old.url);
                  }
                  return { ...prev, [clip.id]: { quality: targetProxy, url } };
                });
              } else {
                pendingAutoProxyRef.current = { clipId: clip.id, quality: targetProxy };
              }
            });
          }
        }
      }

      if (localPos >= clip.trimOutSec - 0.03) {
        const nextClip = tl.clips[idx + 1];
        if (nextClip) {
          pendingResumeSeekRef.current = {
            clipId: nextClip.id,
            localTimeSec: nextClip.trimInSec,
            autoPlay: true,
          };
          setActiveClipId(nextClip.id);
        } else {
          videoEl.pause();
          bgAudioElRef.current?.pause();
          store.setPlaying(false);
          setIsPlayingUi(false);
          seekTimelineTo(0, false);
        }
      }
    });
  }, [isSimple, seekTimelineTo]);

  const applyPendingTicketSwap = useCallback(
    (clipId: string | null, reason: 'pause' | 'clip_switch' | 'media_err_network') => {
      if (!clipId) return false;
      const ctrl = ticketCtrlRef.current;
      const videoEl = videoElRef.current;
      if (!ctrl || !videoEl) return false;
      const swapped = ctrl.consumePendingIfSafe(clipId, reason, videoEl);
      if (!swapped) return false;

      const wasPaused = videoEl.paused;
      const savedTime = swapped.resumeTimeSec;
      pendingResumeSeekRef.current = {
        clipId,
        localTimeSec: savedTime,
        autoPlay: !wasPaused && reason === 'media_err_network',
      };
      setTimeline((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === clipId ? { ...c, streamUrl: swapped.streamUrl } : c
        ),
      }));
      return true;
    },
    []
  );

  const togglePlayPause = useCallback(() => {
    const videoEl = videoElRef.current;
    const store = playheadStoreRef.current;
    if (!videoEl || !store || !timelineRef.current.clips.length) return;

    if (videoEl.paused || videoEl.ended) {
      const curClip =
        timelineRef.current.clips.find((c) => c.id === activeClipIdRef.current) ||
        timelineRef.current.clips[0];
      if (curClip) {
        if (videoEl.currentTime < curClip.trimInSec || videoEl.currentTime >= curClip.trimOutSec) {
          videoEl.currentTime = curClip.trimInSec;
        }
        videoEl.playbackRate = curClip.speed;
        videoEl.volume = curClip.volume;
      }
      void videoEl
        .play()
        .then(() => {
          startPlaybackLoop();
          syncBackgroundAudio(store.getSnapshot().currentTimeSec, true);
        })
        .catch(() => {
          setErrorMsg('Não foi possível iniciar o preview de vídeo.');
        });
    } else {
      videoEl.pause();
      bgAudioElRef.current?.pause();
      store.stopRafLoop();
      store.setPlaying(false);
      setIsPlayingUi(false);

      // V3-Q2: aplica eventual ticket renovado SOMENTE após pausar, preservando currentTime
      applyPendingTicketSwap(activeClipIdRef.current, 'pause');
    }
  }, [applyPendingTicketSwap, startPlaybackLoop, syncBackgroundAudio]);

  // Upload Chunked Direto 250 MB para 3 - Comunicação/Vídeos/brutos
  const handleLocalVideoFilePicked = async (file: File, localFilePath?: string) => {
    setErrorMsg(null);
    setNotice(null);
    const localUrl = resourceTrackerRef.current.createObjectUrl(file);
    const durationSec = await probeLocalVideoDuration(localUrl);
    const check = validateVideoUploadFile(file, durationSec);
    if (!check.ok) {
      resourceTrackerRef.current.revokeObjectUrl(localUrl);
      setErrorMsg(check.error || 'Vídeo inválido.');
      return;
    }

    const clipId = `clip_${Date.now().toString(36)}`;
    const newClip: VideoClipItem = {
      id: clipId,
      label: file.name,
      sourceKind: project.organization_id ? 'edge_drive' : 'local_file',
      localFilePath,
      localObjectUrl: localUrl,
      mimeType: file.type || 'video/mp4',
      sizeBytes: file.size,
      durationSec,
      trimInSec: 0,
      trimOutSec: durationSec,
      volume: 1,
      speed: 1,
      filters: { ...DEFAULT_VIDEO_FILTERS },
    };

    commitTimelineChange((prev) => ({
      ...prev,
      clips: [...prev.clips, newClip],
    }));
    setSelectedClipId(clipId);
    if (!activeClipIdRef.current) setActiveClipId(clipId);

    // Envia em chunks direto Browser -> Edge para `3 - Comunicação/Vídeos/brutos` (livre de P7-A)
    if (!project.organization_id) return;

    const session = await adapter.projects.issueMediaSession({
      organizationId: project.organization_id,
    });
    if (!session.ok || !session.writeTicket || !session.canWriteOrgVault) {
      setNotice(
        'Vídeo adicionado ao preview local. Sem permissão de escrita no Drive da org para upload automático.'
      );
      return;
    }

    const abortCtrl = new AbortController();
    uploadAbortRef.current = abortCtrl;
    setUploadState({
      active: true,
      percent: 0,
      phase: 'Enviando vídeo bruto em partes...',
      fileName: file.name,
    });

    try {
      await adapter.vault.provisionDrive({
        organizationId: project.organization_id,
        projectId: project.id,
        projectTitle: project.title,
      }).catch(() => null);

      const uploadRes = await adapter.platform.uploadTenantFileChunked({
        file,
        folderPath: ORG_DRIVE_PATHS.COMM_VIDEOS_RAW,
        ticket: session.writeTicket,
        ensureFreshTicket: async () => {
          const fresh = await adapter.projects.issueMediaSession({
            organizationId: project.organization_id || '',
          });
          return fresh.writeTicket || session.writeTicket!;
        },
        serverUrl: session.serverUrl,
        overwrite: true,
        maxChunkSizeBytes: 8 * 1024 * 1024,
        signal: abortCtrl.signal,
        onPhaseChange: (phase: string) => {
          setUploadState((prev) => ({
            ...prev,
            phase:
              phase === 'finalizing'
                ? 'Criptografando e finalizando no Edge...'
                : phase === 'completed'
                  ? 'Concluído no Drive'
                  : 'Enviando vídeo bruto em partes...',
          }));
        },
        onProgress: (pct: number) => {
          setUploadState((prev) => ({ ...prev, percent: pct }));
        },
      });

      const uploadedRelPath =
        uploadRes?.item?.relativePath || `${ORG_DRIVE_PATHS.COMM_VIDEOS_RAW}/${file.name}`;
      const signedStream = await adapter.projects.issueMediaSession({
        organizationId: project.organization_id,
        clipPaths: [uploadedRelPath],
      });
      const streamInfo = signedStream.refreshedStreams?.[uploadedRelPath];

      commitTimelineChange((prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === clipId
            ? {
                ...c,
                sourceKind: 'edge_drive',
                relativePath: uploadedRelPath,
                streamUrl: streamInfo?.streamUrl || c.streamUrl,
                streamExpiresAt: streamInfo?.expiresAt || c.streamExpiresAt,
              }
            : c
        ),
      }));
      setNotice(`"${file.name}" salvo em ${ORG_DRIVE_PATHS.COMM_VIDEOS_RAW} (${formatMb(file.size)}).`);
      void loadDriveAssets();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Falha no upload chunked para o Edge. O preview local segue funcionando.'
      );
    } finally {
      setUploadState({ active: false, percent: 0, phase: '' });
      uploadAbortRef.current = null;
    }
  };

  const handlePickDesktopOrBrowserMedia = async () => {
    if (adapter.platform.isDesktopApp()) {
      const paths = await adapter.platform.selectDesktopVideoFiles().catch(() => []);
      if (paths.length > 0) {
        setNotice(
          `Arquivo autorizado para FFmpeg Desktop: ${paths[0].split(/[/\\]/).pop()}. Selecione também abaixo caso deseje pré-visualizar no navegador.`
        );
      }
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'video/mp4,video/quicktime,video/webm,video/x-matroska,video/*';
    input.onchange = () => {
      const f = input.files?.[0];
      if (f) void handleLocalVideoFilePicked(f);
    };
    input.click();
  };

  const handleImportDriveVideo = async (file: OrgDriveFileItem) => {
    if (!file.streamUrl) {
      setErrorMsg('Este arquivo está apenas no cache offline (Edge inacessível).');
      return;
    }
    const durationSec = await probeLocalVideoDuration(file.streamUrl);
    const clipId = `clip_${Date.now().toString(36)}`;
    const newClip: VideoClipItem = {
      id: clipId,
      label: file.displayName || file.name,
      sourceKind: 'edge_drive',
      relativePath: file.resolvedPath || file.path,
      streamUrl: file.streamUrl,
      streamExpiresAt: Date.now() + 4 * 60 * 60 * 1000,
      mimeType: file.mimeType || 'video/mp4',
      sizeBytes: file.sizeBytes || 0,
      durationSec,
      trimInSec: 0,
      trimOutSec: durationSec,
      volume: 1,
      speed: 1,
      filters: { ...DEFAULT_VIDEO_FILTERS },
    };
    commitTimelineChange((prev) => ({ ...prev, clips: [...prev.clips, newClip] }));
    setSelectedClipId(clipId);
    if (!activeClipIdRef.current) setActiveClipId(clipId);
    setNotice(`Clipe "${newClip.label}" adicionado da pasta de vídeos brutos.`);
  };

  const handleAddMusicBankTrack = async (file: OrgDriveFileItem) => {
    if (!file.streamUrl) {
      setErrorMsg('Áudio indisponível offline. Conecte-se ao Edge para carregar do Banco de Músicas.');
      return;
    }
    const durationSec = await probeLocalAudioDuration(file.streamUrl);
    const trackId = `audio_${Date.now().toString(36)}`;
    const track: VideoAudioTrackItem = {
      id: trackId,
      label: file.displayName || file.name,
      source: 'music_bank',
      relativePath: file.resolvedPath || file.path,
      streamUrl: file.streamUrl,
      streamExpiresAt: Date.now() + 4 * 60 * 60 * 1000,
      durationSec,
      startSec: 0,
      trimInSec: 0,
      trimOutSec: Math.min(durationSec, Math.max(5, totalDurationSec || durationSec)),
      volume: 0.35,
      fadeInSec: 0.5,
      fadeOutSec: 1,
    };
    commitTimelineChange((prev) => ({
      ...prev,
      audioTracks: [...prev.audioTracks, track],
    }));
    setNotice(`Trilha "${track.label}" adicionada do Banco de Músicas.`);
  };

  const handleUploadAudioToMusicBank = async (file: File) => {
    if (!project.organization_id) return;
    if (file.size > MAX_VIDEO_UPLOAD_BYTES) {
      setErrorMsg('Arquivo de áudio excede o limite de 250 MB.');
      return;
    }
    const session = await adapter.projects.issueMediaSession({
      organizationId: project.organization_id,
    });
    if (!session.ok || !session.writeTicket || !session.canWriteOrgVault) {
      setErrorMsg('Sem permissão de escrita no Banco de Músicas da organização.');
      return;
    }
    setUploadState({
      active: true,
      percent: 10,
      phase: 'Enviando trilha para o Banco de Músicas...',
      fileName: file.name,
    });
    try {
      await adapter.platform.uploadTenantFileSmart({
        file,
        folderPath: ORG_DRIVE_PATHS.COMM_MUSIC_AUDIO_BANK,
        ticket: session.writeTicket,
        serverUrl: session.serverUrl,
        overwrite: true,
        onProgress: (pct: number) => setUploadState((p) => ({ ...p, percent: pct })),
      });
      setNotice(`Áudio "${file.name}" salvo no Banco de Músicas.`);
      await loadDriveAssets();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao enviar áudio.');
    } finally {
      setUploadState({ active: false, percent: 0, phase: '' });
    }
  };

  const handleUpdateClipTrim = (clipId: string, nextIn: number, nextOut: number) => {
    const clip = timeline.clips.find((c) => c.id === clipId);
    if (!clip) return;
    const check = validateClipTrimRange(nextIn, nextOut, clip.durationSec);
    if (!check.ok) {
      setErrorMsg(check.error || 'Intervalo de corte inválido.');
      return;
    }
    setErrorMsg(null);
    commitTimelineChange((prev) => ({
      ...prev,
      clips: prev.clips.map((c) =>
        c.id === clipId ? { ...c, trimInSec: check.trimInSec, trimOutSec: check.trimOutSec } : c
      ),
    }));
  };

  const handleSplitAtPlayhead = () => {
    const store = playheadStoreRef.current;
    if (!store || !selectedClip) return;
    const res = splitVideoClipAtTime(
      timeline.clips,
      selectedClip.id,
      store.getSnapshot().currentTimeSec
    );
    if (!res.ok) {
      setErrorMsg(res.error || 'Não foi possível dividir o clipe aqui.');
      return;
    }
    setErrorMsg(null);
    commitTimelineChange((prev) => ({ ...prev, clips: res.clips }));
    setNotice('Clipe dividido na posição atual do cursor.');
  };

  const handleAddSubtitleCue = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newSubText.trim();
    if (!clean) return;
    const startSec = Number((playheadStoreRef.current?.getSnapshot().currentTimeSec || 0).toFixed(2));
    const endSec = Number((startSec + Math.max(0.5, newSubDuration)).toFixed(2));
    const cue: VideoSubtitleCue = {
      id: `sub_${Date.now().toString(36)}`,
      startSec,
      endSec,
      text: clean,
    };
    commitTimelineChange((prev) => ({
      ...prev,
      subtitles: [...prev.subtitles, cue].sort((a, b) => a.startSec - b.startSec),
    }));
    setNewSubText('');
  };

  // Dreno da fila offline de voz (A1) na reconexão sem duplicar uploads
  const drainOfflineVoiceQueue = useCallback(
    async (forceAll: boolean) => {
      if (!currentUserId || !project.id || !project.organization_id) return;
      if (drainingVoiceRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      drainingVoiceRef.current = true;
      try {
        const drainRes = await drainStudioVoiceBinaryQueue({
          userId: currentUserId,
          projectId: project.id,
          forceAll,
          executeJob: async (job) => {
            try {
              const session = await adapter.projects.issueMediaSession({
                organizationId: project.organization_id!,
              });
              if (!session.ok || !session.writeTicket || !session.canWriteOrgVault) {
                return { ok: false, retryable: true, error: 'Sessão de mídia indisponível' };
              }
              const blob = rehydrateVoiceJobBlob(job);
              const file = new File([blob], job.metadata.fileName, {
                type: job.metadata.mimeType || 'audio/webm',
              });
              const uploadRes = (await adapter.platform.uploadTenantFileSmart({
                file,
                folderPath: ORG_DRIVE_PATHS.COMM_MUSIC_AUDIO_BANK,
                ticket: session.writeTicket,
                serverUrl: session.serverUrl,
                overwrite: true,
              })) as { item?: { relativePath?: string } } | undefined;
              const relPath =
                uploadRes?.item?.relativePath ||
                `${ORG_DRIVE_PATHS.COMM_MUSIC_AUDIO_BANK}/${job.metadata.fileName}`;
              const signed = await adapter.projects.issueMediaSession({
                organizationId: project.organization_id!,
                clipPaths: [relPath],
              });
              const streamUrl = signed.refreshedStreams?.[relPath]?.streamUrl;
              const expiresAt = signed.refreshedStreams?.[relPath]?.expiresAt;
              commitTimelineChange((prev) => ({
                ...prev,
                audioTracks: prev.audioTracks.map((a) =>
                  a.id === job.metadata.trackId || a.relativePath === job.metadata.relativePath
                    ? {
                        ...a,
                        relativePath: relPath,
                        streamUrl: streamUrl || a.streamUrl,
                        streamExpiresAt: expiresAt || a.streamExpiresAt,
                      }
                    : a
                ),
              }));
              return { ok: true };
            } catch (err: unknown) {
              return {
                ok: false,
                retryable: true,
                error: err instanceof Error ? err.message : 'Falha ao enviar áudio pendente',
              };
            }
          },
        });
        if (drainRes.syncedCount > 0) {
          setNotice(`${drainRes.syncedCount} narração(ões) offline sincronizada(s) com o Edge.`);
        }
      } finally {
        drainingVoiceRef.current = false;
      }
    },
    [adapter.platform, adapter.projects, commitTimelineChange, currentUserId, project.id, project.organization_id]
  );

  useEffect(() => {
    void drainOfflineVoiceQueue(false);
    const onOnline = () => {
      void drainOfflineVoiceQueue(true);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [drainOfflineVoiceQueue]);

  const stageCallbacks = useMemo<VideoStageCallbacks>(
    () => ({
      onUpdateOverlay: (overlayId, patch) => {
        commitTimelineChange((prev) => {
          const nle = normalizeNleTimelinePayload(prev);
          return {
            ...nle,
            overlayClips: (nle.overlayClips ?? []).map((o) =>
              o.id === overlayId ? { ...o, ...patch } : o
            ),
          } as StudioVideoTimelinePayload;
        });
      },
      onUpdateTextOverlay: (textId, patch) => {
        commitTimelineChange((prev) => {
          const nle = normalizeNleTimelinePayload(prev);
          return {
            ...nle,
            textOverlays: (nle.textOverlays ?? []).map((t) =>
              t.id === textId ? { ...t, ...patch } : t
            ),
          } as StudioVideoTimelinePayload;
        });
      },
      onAddKeyframeAtPlayhead: (targetType, targetId, timeSec) => {
        commitTimelineChange((prev) => {
          const nle = normalizeNleTimelinePayload(prev);
          if (targetType !== 'overlay') return nle as StudioVideoTimelinePayload;
          return {
            ...nle,
            overlayClips: (nle.overlayClips ?? []).map((o) => {
              if (o.id !== targetId) return o;
              const nextKf = {
                timeSec,
                x: o.x,
                y: o.y,
                scale: o.scale,
                rotation: o.rotation,
                opacity: o.opacity,
              };
              const kfs = [
                ...(o.keyframes ?? []).filter((k) => Math.abs(k.timeSec - timeSec) > 0.01),
                nextKf,
              ].sort((a, b) => a.timeSec - b.timeSec);
              return { ...o, keyframes: kfs };
            }),
          } as StudioVideoTimelinePayload;
        });
      },
      onSelectTarget: (target) => {
        if (!target) {
          setSelectedNleTarget(null);
          return;
        }
        const trackMap: Record<'overlay' | 'text' | 'clip', VideoNleTrackKey> = {
          overlay: 'V2',
          text: 'T1',
          clip: 'V1',
        };
        setSelectedNleTarget({ track: trackMap[target.type], id: target.id });
      },
    }),
    [commitTimelineChange]
  );

  const voiceCallbacks = useMemo<VideoVoiceRecorderCallbacks>(
    () => ({
      onVoiceTrackRecorded: async ({ blob, durationSec, startSec, mimeType, label }) => {
        const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm';
        const fileName = `voz-${Date.now().toString(36)}.${ext}`;
        let localFilePath: string | undefined;
        if (capabilities?.electronFfmpegAvailable) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const staged = await adapter.platform.stageDesktopTempMediaFile({
            filename: fileName,
            bytes,
            mimeType,
          });
          if (staged.ok && staged.filePath) localFilePath = staged.filePath;
        }
        let relativePath: string | undefined;
        let streamUrl: string | undefined;
        let streamExpiresAt: number | undefined;
        if (project.organization_id) {
          const session = await adapter.projects.issueMediaSession({
            organizationId: project.organization_id || '',
          });
          if (!session.ok || !session.writeTicket || !session.canWriteOrgVault) {
            throw Object.assign(new Error('Edge indisponível para envio de voz'), { status: 503 });
          }
          const file = new File([blob], fileName, { type: mimeType });
          const uploadRes = (await adapter.platform.uploadTenantFileSmart({
            file,
            folderPath: ORG_DRIVE_PATHS.COMM_MUSIC_AUDIO_BANK,
            ticket: session.writeTicket,
            serverUrl: session.serverUrl,
            overwrite: true,
          })) as { item?: { relativePath?: string } } | undefined;
          relativePath =
            uploadRes?.item?.relativePath || `${ORG_DRIVE_PATHS.COMM_MUSIC_AUDIO_BANK}/${fileName}`;
          const signed = await adapter.projects.issueMediaSession({
            organizationId: project.organization_id || '',
            clipPaths: [relativePath],
          });
          streamUrl = signed.refreshedStreams?.[relativePath]?.streamUrl;
          streamExpiresAt = signed.refreshedStreams?.[relativePath]?.expiresAt;
        }
        const localObjectUrl = URL.createObjectURL(blob);
        resourceTrackerRef.current.trackObjectUrl(localObjectUrl);
        const trackId = `voice_${Date.now().toString(36)}`;
        const voiceTrack: VideoAudioTrackNleItem = {
          id: trackId,
          label,
          source: 'local',
          durationSec: Math.max(0.5, durationSec),
          fadeInSec: 0,
          fadeOutSec: 0,
          role: 'voice',
          relativePath,
          localFilePath,
          localObjectUrl,
          streamUrl,
          streamExpiresAt,
          startSec,
          trimInSec: 0,
          trimOutSec: Math.max(0.5, durationSec),
          volume: 1,
        };
        commitTimelineChange((prev) => ({
          ...prev,
          audioTracks: [...prev.audioTracks, voiceTrack],
        }));
      },
      onImportProjectSlide: async ({ slideId, slideTitle, pngBytes }) => {
        const fileName = `slide-${slideId}-${Date.now().toString(36)}.png`;
        let localFilePath: string | undefined;
        if (capabilities?.electronFfmpegAvailable) {
          const staged = await adapter.platform.stageDesktopTempMediaFile({
            filename: fileName,
            bytes: pngBytes,
            mimeType: 'image/png',
          });
          if (staged.ok && staged.filePath) localFilePath = staged.filePath;
        }
        const blobBytes = new Uint8Array(pngBytes.byteLength);
        blobBytes.set(pngBytes);
        const blob = new Blob([blobBytes], { type: 'image/png' });
        const localObjectUrl = URL.createObjectURL(blob);
        resourceTrackerRef.current.trackObjectUrl(localObjectUrl);
        const overlayItem: VideoOverlayClipItem = {
          id: `ov_${Date.now().toString(36)}`,
          track: 'V2',
          kind: 'slide',
          sourceKind: 'studio_slide',
          label: slideTitle || 'Slide do Projeto',
          localFilePath,
          localObjectUrl,
          startSec: playheadStoreRef.current.getSnapshot().currentTimeSec,
          durationSec: 4,
          trimInSec: 0,
          trimOutSec: 4,
          x: 0.5,
          y: 0.5,
          scale: 0.45,
          rotation: 0,
          opacity: 1,
          pipMode: 'pip_corner',
        };
        commitTimelineChange((prev) => {
          const nle = normalizeNleTimelinePayload(prev);
          return {
            ...nle,
            overlayClips: [...(nle.overlayClips ?? []), overlayItem],
          } as StudioVideoTimelinePayload;
        });
      },
      onStageTempMedia: (input) => adapter.platform.stageDesktopTempMediaFile(input),
    }),
    [adapter.platform, adapter.projects, capabilities?.electronFfmpegAvailable, commitTimelineChange, project.organization_id]
  );

  const stageUrlIfEphemeral = async (
    candidateUrl: string | undefined,
    fallbackName: string,
    mimeType: string
  ): Promise<string | undefined> => {
    if (!candidateUrl) return undefined;
    if (!candidateUrl.startsWith('blob:') && !candidateUrl.startsWith('data:')) return undefined;
    const resp = await fetch(candidateUrl);
    const bytes = new Uint8Array(await resp.arrayBuffer());
    const staged = await adapter.platform.stageDesktopTempMediaFile({
      filename: fallbackName,
      bytes,
      mimeType,
    });
    if (!staged.ok || !staged.filePath) {
      throw new Error(staged.error || `Falha ao preparar arquivo temporário "${fallbackName}" para FFmpeg.`);
    }
    return staged.filePath;
  };

  // Exportação adaptativa (Electron FFmpeg / WebCodecs + mp4-muxer + OPFS / WebM / Capacitor Share)
  const handleExportVideo = async (mode: 'auto' | 'webm', alsoUploadToDrive = false) => {
    if (!timeline.clips.length || exporting) return;
    setErrorMsg(null);
    setNotice(null);

    const slugName = `${project.title || 'video-studio'}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'video-studio';

    if (mode === 'auto' && capabilities?.electronFfmpegAvailable) {
      setExporting(true);
      setExportProgress(25);
      setExportLabel('Preparando mídias e exportando MP4 nativo via FFmpeg Desktop...');
      try {
        const baseNle = normalizeNleTimelinePayload(timeline);
        const stagedClips = await Promise.all(
          baseNle.clips.map(async (c, idx) => {
            let localFilePath = c.localFilePath;
            if (!localFilePath) {
              localFilePath = await stageUrlIfEphemeral(
                c.localObjectUrl || (c.streamUrl?.startsWith('blob:') ? c.streamUrl : undefined),
                `clip-${idx}.mp4`,
                'video/mp4'
              );
            }
            const safeStreamUrl =
              c.streamUrl && !c.streamUrl.startsWith('blob:') && !c.streamUrl.startsWith('data:')
                ? c.streamUrl
                : undefined;
            return { ...c, localFilePath, streamUrl: safeStreamUrl };
          })
        );
        const stagedOverlays = await Promise.all(
          (baseNle.overlayClips ?? []).map(async (o, idx) => {
            let localFilePath = o.localFilePath;
            if (!localFilePath) {
              const ephem =
                o.localObjectUrl ||
                o.dataUrl ||
                (o.streamUrl?.startsWith('blob:') || o.streamUrl?.startsWith('data:')
                  ? o.streamUrl
                  : undefined);
              localFilePath = await stageUrlIfEphemeral(
                ephem,
                `overlay-${idx}.${o.kind === 'video' ? 'mp4' : 'png'}`,
                o.kind === 'video' ? 'video/mp4' : 'image/png'
              );
            }
            const safeStreamUrl =
              o.streamUrl && !o.streamUrl.startsWith('blob:') && !o.streamUrl.startsWith('data:')
                ? o.streamUrl
                : undefined;
            return { ...o, localFilePath, streamUrl: safeStreamUrl };
          })
        );
        const stagedAudio = await Promise.all(
          baseNle.audioTracks.map(async (a, idx) => {
            let localFilePath = a.localFilePath;
            if (!localFilePath) {
              localFilePath = await stageUrlIfEphemeral(
                a.localObjectUrl || (a.streamUrl?.startsWith('blob:') ? a.streamUrl : undefined),
                `audio-${idx}.webm`,
                'audio/webm'
              );
            }
            const safeStreamUrl =
              a.streamUrl && !a.streamUrl.startsWith('blob:') && !a.streamUrl.startsWith('data:')
                ? a.streamUrl
                : undefined;
            return { ...a, localFilePath, streamUrl: safeStreamUrl };
          })
        );

        const ffmpegInput = buildFfmpegNleExportInput(
          {
            ...baseNle,
            clips: stagedClips,
            overlayClips: stagedOverlays,
            audioTracks: stagedAudio,
          },
          { suggestedFilename: `${slugName}.mp4` }
        );
        const res = await adapter.platform.exportDesktopVideoFfmpeg(ffmpegInput);
        if (res.canceled) {
          setExportLabel(null);
        } else if (!res.ok) {
          setErrorMsg(res.error || 'Falha na exportação FFmpeg.');
        } else {
          setNotice(`Vídeo exportado via FFmpeg em ${res.filePath}`);
        }
      } finally {
        setExporting(false);
        setExportProgress(0);
        setExportLabel(null);
      }
      return;
    }

    const abortCtrl = new AbortController();
    exportAbortRef.current = abortCtrl;
    setExporting(true);
    setExportProgress(2);
    setExportLabel('Preparando exportação...');

    try {
      let exported: { blob: Blob; mimeType: string };
      let ext = 'mp4';

      const effectiveMode: 'auto' | 'webm' =
        mode === 'auto' && preferWebmForAudio && isSimple ? 'webm' : mode;
      const exportedSilentMp4WithoutAac = Boolean(
        effectiveMode === 'auto' &&
          capabilities?.h264Supported &&
          !capabilities?.aacAudioSupported &&
          hasTimelineAudio
      );

      if (effectiveMode === 'auto' && capabilities?.h264Supported) {
        exported = await exportVideoWithWebCodecsMp4({
          timeline,
          codecString: capabilities.h264CodecString || undefined,
          useOpfs: capabilities.opfsSupported,
          signal: abortCtrl.signal,
          onProgress: (pct, lbl) => {
            setExportProgress(pct);
            setExportLabel(lbl);
          },
        });
      } else {
        ext = 'webm';
        exported = await exportVideoWithMediaRecorderWebM({
          timeline,
          signal: abortCtrl.signal,
          onProgress: (pct, lbl) => {
            setExportProgress(pct);
            setExportLabel(lbl);
          },
        });
      }

      const fileName = `${slugName}.${ext}`;

      if (alsoUploadToDrive && project.organization_id) {
        const targetFolder = isLockedApproved
          ? ORG_DRIVE_PATHS.COMM_VIDEOS
          : ORG_DRIVE_PATHS.COMM_VIDEOS_RAW;
        const session = await adapter.projects.issueMediaSession({
          organizationId: project.organization_id,
        });
        if (!session.ok || !session.writeTicket || !session.canWriteOrgVault) {
          throw new Error('Sem permissão de escrita para enviar o vídeo exportado ao Drive.');
        }
        setExportProgress(97);
        setExportLabel(`Enviando para ${targetFolder}...`);
        const fileObj = new File([exported.blob], fileName, { type: exported.mimeType });
        await adapter.platform.uploadTenantFileChunked({
          file: fileObj,
          folderPath: targetFolder,
          ticket: session.writeTicket,
          serverUrl: session.serverUrl,
          overwrite: true,
          maxChunkSizeBytes: 8 * 1024 * 1024,
          onProgress: (pct: number) => setExportProgress(pct),
        });
        setNotice(`Vídeo "${fileName}" salvo em ${targetFolder}!`);
      } else {
        const shareRes = await saveOrShareExportedVideoBlob(
          exported.blob,
          fileName,
          adapter.platform.saveOrShareBlob
        );
        if (!shareRes.ok) {
          throw new Error(shareRes.error || 'Falha ao salvar vídeo exportado.');
        }
        setNotice(
          exportedSilentMp4WithoutAac
            ? `Download de "${fileName}" concluído SEM ÁUDIO (este navegador não possui encoder AAC mp4a.40.2). Use WebM para manter música e voz.`
            : shareRes.sharedOnAndroid
              ? `Vídeo "${fileName}" pronto para compartilhamento no Android.`
              : `Download de "${fileName}" concluído (${formatMb(exported.blob.size)}).`
        );
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro durante a exportação do vídeo.');
    } finally {
      setExporting(false);
      setExportProgress(0);
      setExportLabel(null);
      exportAbortRef.current = null;
    }
  };

  const activeProxy = activeClip ? proxyUrlsByClipId[activeClip.id] : undefined;
  const useProxyForActive =
    !isPlayingUi &&
    previewTier !== 'original' &&
    Boolean(activeProxy) &&
    (activeProxy!.quality === previewTier || previewTier === '480p');
  const activeSrc = useProxyForActive
    ? activeProxy!.url
    : activeClip?.localObjectUrl || activeClip?.streamUrl || '';
  const activeFilterCss = activeClip ? buildCssFilterFromVideoConfig(activeClip.filters) : 'none';

  return (
    <div className="backdrop-card space-y-4">
      {/* Cabeçalho do Editor de Vídeo */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border-subtle">
        <div className="min-w-0">
          <h3 className="text-sm sm:text-base font-black text-fg truncate">
            {isSimple ? 'Estúdio de Vídeo' : 'Fase 3 — Editor de Vídeo 60 FPS'}
          </h3>
          <p className="text-[11px] text-fg-muted">
            {isSimple
              ? 'Adicione clipes, escolha uma música de fundo, ajuste legendas e exporte.'
              : `Timeline v${serverVersion} • ${timeline.aspectRatio} (${timeline.width}x${timeline.height}) • Limite 250 MB / 3 min`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span
            className={`px-2.5 py-1 rounded-lg border font-semibold ${
              saveState === 'saved'
                ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                : saveState === 'conflict' || saveState === 'error'
                  ? 'border-rose-500/40 text-rose-700 dark:text-rose-300'
                  : 'border-amber-500/40 text-amber-700 dark:text-amber-300'
            }`}
          >
            {saveState === 'saved'
              ? 'Salvo'
              : saveState === 'saving'
                ? 'Salvando...'
                : saveState === 'conflict'
                  ? `Conflito v${conflictVersion ?? ''}`
                  : saveState === 'error'
                    ? 'Erro ao salvar'
                    : 'Alterações pendentes'}
          </span>

          {!isLockedApproved && (
            <select
              aria-label="Formato do vídeo"
              value={timeline.aspectRatio}
              onChange={(e) => {
                const aspect = e.target.value as VideoAspectPreset;
                const dims = VIDEO_ASPECT_DIMENSIONS[aspect];
                commitTimelineChange((prev) => ({
                  ...prev,
                  aspectRatio: aspect,
                  width: dims.width,
                  height: dims.height,
                }));
              }}
              className="px-2.5 py-1 rounded-lg border border-border-subtle bg-app text-fg font-semibold"
            >
              {(Object.keys(VIDEO_ASPECT_DIMENSIONS) as VideoAspectPreset[]).map((k) => (
                <option key={k} value={k}>
                  {VIDEO_ASPECT_DIMENSIONS[k].label}
                </option>
              ))}
            </select>
          )}
          {onFinishInProject && (
            <button
              type="button"
              onClick={async () => {
                if (!isLockedApproved) {
                  await persistToPostgres(timeline);
                }
                onFinishInProject();
              }}
              className="px-3 py-1 rounded-lg bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer flex items-center gap-1"
            >
              <span>Finalizar no projeto</span>
              <span className="material-symbols-outlined text-[14px]">check</span>
            </button>
          )}
        </div>
      </div>

      {/* Banner Mobile (< 640px) dispensável — Q21 (todas as ferramentas continuam desbloqueadas) */}
      {!mobileBannerDismissed && (
        <div
          role="status"
          className="sm:hidden px-3 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 text-[11px] flex items-center justify-between gap-2 text-fg"
        >
          <span className="font-semibold">
            Recomendado em tela maior para cortes precisos
          </span>
          <button
            type="button"
            onClick={() => setMobileBannerDismissed(true)}
            aria-label="Dispensar aviso de tela pequena"
            className="px-2 py-0.5 rounded-lg border border-border-subtle text-[10px] font-bold hover:bg-surface-hover cursor-pointer shrink-0"
          >
            Dispensar
          </button>
        </div>
      )}

      {/* Banner de Capacidade Prévia (V3-Q11 / V3-Q12) */}
      {capabilities && (
        <div
          role="status"
          className={`px-3 py-2 rounded-xl border backdrop-card-inner text-[11px] flex flex-wrap items-center justify-between gap-2 ${
            capabilities.needsFormatChoiceBeforeEdit ? 'border-amber-500/40' : 'border-border-subtle'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[16px] text-[var(--accent-primary-text)] shrink-0">
              movie_filter
            </span>
            <span className="font-semibold text-fg">
              {isSimple ? capabilities.simpleSummaryLabel : capabilities.summaryLabel}
            </span>
          </div>
          {!isSimple && (
            <span className="font-mono text-[10px] text-fg-muted">
              H.264 WebCodecs: {capabilities.h264Supported ? 'Sim' : 'Não'} • AAC:{' '}
              {capabilities.aacAudioSupported ? 'Sim' : 'Não'} • OPFS:{' '}
              {capabilities.opfsSupported ? 'Sim' : 'Não'} • FFmpeg Desktop:{' '}
              {capabilities.electronFfmpegAvailable ? 'Sim' : 'Não'}
            </span>
          )}
        </div>
      )}

      {/* Banner de Recuperação Local Cifrada */}
      {recoveryCandidate && !isLockedApproved && (
        <div
          role="status"
          className="p-3 rounded-xl border border-amber-500/40 backdrop-card-inner text-xs flex flex-wrap items-center justify-between gap-2"
        >
          <div>
            <p className="font-bold text-fg">Rascunho local de vídeo encontrado neste dispositivo</p>
            <p className="text-[11px] text-fg-muted">
              Salvo em {new Date(recoveryCandidate.updatedAt).toLocaleTimeString('pt-BR')} antes da última sincronização.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTimeline(recoveryCandidate.payload);
                setSelectedClipId(recoveryCandidate.payload.clips[0]?.id || null);
                setActiveClipId(recoveryCandidate.payload.clips[0]?.id || null);
                setRecoveryCandidate(null);
                setSaveState('dirty');
              }}
              className="px-3 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer"
            >
              Restaurar rascunho
            </button>
            <button
              type="button"
              onClick={() => setRecoveryCandidate(null)}
              className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg-secondary cursor-pointer"
            >
              Ignorar
            </button>
          </div>
        </div>
      )}

      {/* Banner de Conflito 409 */}
      {saveState === 'conflict' && (
        <div
          role="alert"
          className="p-3 rounded-xl border border-rose-500/40 backdrop-card-inner text-xs flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            Outro colaborador atualizou a timeline para v{conflictVersion ?? '?'}. Deseja sobrescrever com sua versão local?
          </span>
          <button
            type="button"
            onClick={() => void persistToPostgres(timeline, true)}
            className="px-3 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
          >
            Sobrescrever com local
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="px-3 py-2 rounded-xl border border-emerald-500/40 backdrop-card-inner text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center justify-between gap-2"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-fg-muted hover:text-fg cursor-pointer"
          >
            ×
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="px-3 py-2 rounded-xl border border-rose-500/40 backdrop-card-inner text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-between gap-2"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-fg-muted hover:text-fg cursor-pointer"
          >
            ×
          </button>
        </div>
      )}

      {/* Abas responsivas para 375px */}
      <div className="grid grid-cols-5 gap-1 md:hidden border-b border-border-subtle pb-2 text-[10px] font-bold">
        {(
          [
            ['preview', 'Preview'],
            ['clips', `Clipes (${timeline.clips.length})`],
            ['audio', 'Músicas'],
            ['subtitles', 'Legendas'],
            ['export', 'Exportar'],
          ] as Array<[VideoMobileTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setMobileTab(id)}
            className={`py-1.5 px-1 rounded-lg truncate cursor-pointer ${
              mobileTab === id
                ? 'bg-accent-primary text-on-accent-primary'
                : 'text-fg-secondary hover:bg-surface-hover'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Layout Principal: Preview + Timeline 60 FPS | Inspetor */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
        {/* Coluna Esquerda: Player & Scrub 60 FPS */}
        <div
          className={`md:col-span-7 space-y-3 ${
            mobileTab === 'preview' ? 'block' : 'hidden md:block'
          }`}
        >
          {/* Palco Darkroom do Vídeo isolado por ErrorBoundary (M9) */}
          <StudioEngineErrorBoundary
            key={previewResetKey}
            engineKind="video"
            projectId={project.id}
            userId={currentUserId}
            isSimple={isSimple}
            onRecoverSnapshot={(snap) => {
              if (snap?.payload) {
                const recovered = parseVideoTimelinePayload(snap.payload);
                setTimeline(recovered);
                setSelectedClipId(recovered.clips[0]?.id || null);
                setActiveClipId(recovered.clips[0]?.id || null);
                setSaveState('dirty');
                setNotice('Timeline restaurada do backup local cifrado.');
              }
            }}
            onResetEngine={() => setPreviewResetKey((k) => k + 1)}
          >
            <div
              data-darkroom="true"
              className="relative w-full bg-black rounded-xl overflow-hidden flex items-center justify-center border border-border-subtle"
              style={{
                aspectRatio: `${timeline.width} / ${timeline.height}`,
                maxHeight: '420px',
              }}
            >
              <StudioVideoInteractiveStage
                width={timeline.width}
                height={timeline.height}
                overlays={nleTimeline.overlayClips ?? []}
                textOverlays={nleTimeline.textOverlays ?? []}
                subtitles={timeline.subtitles}
                playhead={stagePlayheadAdapter}
                engine={videoNleEngine}
                callbacks={stageCallbacks}
                trackStates={nleTimeline.trackStates}
                fps={timeline.fps}
                selected={
                  selectedNleTarget
                    ? {
                        type:
                          selectedNleTarget.track === 'V2'
                            ? 'overlay'
                            : selectedNleTarget.track === 'T1'
                              ? 'text'
                              : 'clip',
                        id: selectedNleTarget.id,
                      }
                    : null
                }
                className="w-full h-full"
              >
                {activeSrc ? (
                <video
                  ref={videoElRef}
                  crossOrigin="anonymous"
                  src={activeSrc}
                  playsInline
                  preload="metadata"
                  style={{ filter: activeFilterCss }}
                  className="w-full h-full object-contain"
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    const pending = pendingResumeSeekRef.current;
                    if (pending && pending.clipId === activeClip?.id) {
                      v.currentTime = pending.localTimeSec;
                      v.playbackRate = activeClip.speed;
                      v.volume = activeClip.volume;
                      const shouldAutoPlay = pending.autoPlay;
                      pendingResumeSeekRef.current = null;
                      if (shouldAutoPlay) {
                        void v.play().then(() => startPlaybackLoop()).catch(() => {});
                      }
                    } else if (activeClip) {
                      v.currentTime = activeClip.trimInSec;
                      v.playbackRate = activeClip.speed;
                      v.volume = activeClip.volume;
                    }
                  }}
                  onPause={(e) => {
                    const pausedAtSec = e.currentTarget.currentTime;
                    playheadStoreRef.current?.stopRafLoop();
                    playheadStoreRef.current?.setPlaying(false);
                    setIsPlayingUi(false);
                    bgAudioElRef.current?.pause();
                    if (activeClip?.id) {
                      const willSwapProxy =
                        previewTier !== 'original' && Boolean(proxyUrlsByClipId[activeClip.id]);
                      if (willSwapProxy && !pendingResumeSeekRef.current) {
                        pendingResumeSeekRef.current = {
                          clipId: activeClip.id,
                          localTimeSec: pausedAtSec,
                          autoPlay: false,
                        };
                      }
                      applyPendingTicketSwap(activeClip.id, 'pause');
                    }
                    const queuedProxy = pendingAutoProxyRef.current;
                    if (queuedProxy) {
                      pendingAutoProxyRef.current = null;
                      const targetClip = timelineRef.current.clips.find(
                        (c) => c.id === queuedProxy.clipId
                      );
                      if (targetClip) {
                        void ensureProxyForClip(targetClip, queuedProxy.quality);
                      }
                    }
                  }}
                  onError={(e) => {
                    const mediaErr = e.currentTarget.error;
                    if (mediaErr && activeClip?.id) {
                      const recovered = applyPendingTicketSwap(activeClip.id, 'media_err_network');
                      if (recovered) return;
                    }
                    setErrorMsg(
                      'Erro ao reproduzir stream do vídeo. Verifique a conexão com o Edge ou reimporte o arquivo.'
                    );
                  }}
                />
              ) : (
                <div className="p-6 text-center space-y-2 text-zinc-300 text-xs">
                  <span className="material-symbols-outlined text-3xl text-zinc-400">video_call</span>
                  <p className="font-semibold">Nenhum clipe na linha do tempo</p>
                  <p className="text-[11px] text-zinc-400">
                    Envie um vídeo (até 250 MB / 3 min) ou importe de Vídeos Brutos.
                  </p>
                </div>
              )}

              {/* Overlay de Legenda 60 FPS atualizado via DOM ref */}
              <div
                ref={subtitleOverlayRef}
                style={{ display: 'none' }}
                className="absolute bottom-4 left-1/2 -translate-x-1/2 max-w-[85%] px-3 py-1.5 rounded-lg bg-black/75 text-white text-xs sm:text-sm font-bold text-center pointer-events-none"
              ></div>
              </StudioVideoInteractiveStage>
            </div>
          </StudioEngineErrorBoundary>

          {/* Qualidade de Prévia & Cache LRU 150 MB (M9) */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg-muted">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span>{isSimple ? 'Qualidade da prévia:' : 'Preview:'}</span>
              <select
                aria-label="Qualidade da prévia de vídeo"
                value={previewQualityMode === 'auto' ? 'auto' : previewTier}
                onChange={(e) => {
                  const val = e.target.value;
                  if (videoElRef.current && activeClip) {
                    pendingResumeSeekRef.current = {
                      clipId: activeClip.id,
                      localTimeSec: videoElRef.current.currentTime || activeClip.trimInSec,
                      autoPlay: false,
                    };
                  }
                  if (val === 'auto') {
                    setPreviewQualityMode('auto');
                    previewQualityCtrlRef.current.setMode('auto', 'original');
                    setPreviewTier('original');
                  } else {
                    const tier = val as VideoPreviewQualityTier;
                    setPreviewQualityMode('manual');
                    previewQualityCtrlRef.current.setMode('manual', tier);
                    setPreviewTier(tier);
                    if (activeClip && (tier === '480p' || tier === '720p')) {
                      void ensureProxyForClip(activeClip, tier);
                    }
                  }
                }}
                className="px-2 py-0.5 rounded-lg border border-border-subtle bg-app text-fg font-semibold"
              >
                <option value="auto">
                  {isSimple
                    ? previewTier === 'original'
                      ? 'Automático (normal)'
                      : 'Automático (leve)'
                    : `Automático (${previewTier})`}
                </option>
                <option value="original">{isSimple ? 'Qualidade normal' : 'Original'}</option>
                <option value="720p">{isSimple ? 'Qualidade média' : 'Proxy 720p'}</option>
                <option value="480p">{isSimple ? 'Qualidade leve' : 'Proxy 480p'}</option>
              </select>
              {proxyGenerating && (
                <span className="font-mono text-[var(--accent-primary-text)]">
                  {isSimple ? 'Ajustando prévia...' : 'Gerando proxy...'}
                </span>
              )}
            </div>

            {!isSimple && (
              <div className="flex items-center gap-2 font-mono text-[10px]">
                {cacheUsageLabel && <span>Cache LRU: {cacheUsageLabel}</span>}
                <button
                  type="button"
                  onClick={() => {
                    void clearVideoProxyCache().then(() => {
                      setProxyUrlsByClipId({});
                      void refreshCacheStatsLabel();
                    });
                  }}
                  className="underline hover:text-fg cursor-pointer"
                >
                  Limpar cache
                </button>
              </div>
            )}
          </div>

          <audio ref={bgAudioElRef} crossOrigin="anonymous" preload="metadata" className="hidden" />

          {/* Barra de Controles + Scrub 60 FPS */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!timeline.clips.length}
                  onClick={togglePlayPause}
                  className="px-3.5 py-1.5 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover text-xs font-bold cursor-pointer disabled:opacity-40 flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    {isPlayingUi ? 'pause' : 'play_arrow'}
                  </span>
                  <span>{isPlayingUi ? 'Pausar' : 'Reproduzir'}</span>
                </button>

                {!isLockedApproved && selectedClip && (
                  <button
                    type="button"
                    onClick={handleSplitAtPlayhead}
                    className="px-2.5 py-1.5 rounded-xl border border-border-subtle hover:bg-surface-hover text-xs font-semibold text-fg cursor-pointer flex items-center gap-1"
                  >
                    <span className="material-symbols-outlined text-[15px]">content_cut</span>
                    <span>Dividir no cursor</span>
                  </button>
                )}
              </div>

              <span ref={timecodeRef} className="text-xs font-mono font-bold text-fg">
                {formatTimecode(0)} / {formatTimecode(totalDurationSec)}
              </span>
            </div>

            {/* Scrub Bar 60 FPS manipulada diretamente via refs */}
            <div
              ref={scrubTrackRef}
              role="slider"
              aria-label="Linha do tempo do vídeo"
              aria-valuemin={0}
              aria-valuemax={totalDurationSec}
              aria-valuenow={0}
              tabIndex={0}
              onPointerDown={(e) => {
                if (!scrubTrackRef.current || totalDurationSec <= 0) return;
                const rect = scrubTrackRef.current.getBoundingClientRect();
                const updateFromClientX = (clientX: number) => {
                  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
                  seekTimelineTo(ratio * totalDurationSec, false);
                };
                updateFromClientX(e.clientX);
                const onMove = (ev: PointerEvent) => updateFromClientX(ev.clientX);
                const onUp = () => {
                  window.removeEventListener('pointermove', onMove);
                  window.removeEventListener('pointerup', onUp);
                };
                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
              }}
              className="relative h-4 rounded-full backdrop-card-inner border border-border-subtle cursor-pointer select-none touch-none flex items-center"
            >
              <div
                ref={progressFillRef}
                style={{ width: '0%' }}
                className="h-full rounded-full bg-accent-primary/80 pointer-events-none"
              ></div>
              <div
                ref={playheadThumbRef}
                style={{ left: '0%' }}
                className="absolute -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-accent-primary border-2 border-white shadow pointer-events-none"
              ></div>
            </div>

            {/* Faixa Visual de Clipes */}
            {timeline.clips.length > 0 && (
              <div className="flex items-center gap-1 overflow-x-auto pb-1">
                {timeline.clips.map((clip, idx) => {
                  const dur = getClipTimelineDurationSec(clip);
                  const isSel = clip.id === selectedClip?.id;
                  return (
                    <button
                      key={clip.id}
                      type="button"
                      onClick={() => {
                        setSelectedClipId(clip.id);
                        let startSec = 0;
                        for (let i = 0; i < idx; i++) {
                          startSec += getClipTimelineDurationSec(timeline.clips[i]);
                        }
                        seekTimelineTo(startSec, false);
                      }}
                      className={`px-2.5 py-1.5 rounded-lg border text-left text-[11px] shrink-0 cursor-pointer transition-colors ${
                        isSel
                          ? 'border-accent-primary backdrop-card-inner font-bold text-fg'
                          : 'border-border-subtle text-fg-secondary hover:bg-surface-hover'
                      }`}
                    >
                      <span className="block truncate max-w-[130px]">
                        {idx + 1}. {clip.label}
                      </span>
                      <span className="text-[10px] font-mono text-fg-muted">
                        {formatTimecode(dur)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Timeline Multi-Faixa NLE (V2 / V1 / T1 / A1 / A2) */}
            {!isSimple && (
              <StudioVideoTimelineNle
                payload={nleTimeline}
                onChange={(next) => commitTimelineChange(() => next as StudioVideoTimelinePayload)}
                playhead={timelinePlayheadAdapter}
                engine={videoNleEngine}
                selectedId={selectedNleTarget?.id ?? null}
                onSelect={setSelectedNleTarget}
              />
            )}
          </div>
        </div>

        {/* Coluna Direita: Inspetor (Clipes / Banco de Músicas / Legendas / Export) */}
        <div className="md:col-span-5 space-y-3 border-t md:border-t-0 md:border-l border-border-subtle pt-3 md:pt-0 md:pl-4">
          {/* Sub-abas desktop */}
          <div className="hidden md:grid grid-cols-4 gap-1 border-b border-border-subtle pb-2 text-[11px] font-bold">
            {(
              [
                ['clips', 'Clipes'],
                ['audio', 'Músicas'],
                ['subtitles', 'Legendas'],
                ['export', 'Exportar'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setInspectorTab(id)}
                className={`py-1.5 px-2 rounded-lg cursor-pointer ${
                  inspectorTab === id
                    ? 'bg-accent-primary text-on-accent-primary'
                    : 'text-fg-secondary hover:bg-surface-hover'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Barra de Upload Chunked em andamento */}
          {uploadState.active && (
            <div className="py-2.5 border-y border-border-subtle space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-fg truncate">{uploadState.phase}</span>
                <span className="font-mono font-bold text-[var(--accent-primary-text)]">
                  {uploadState.percent}%
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full backdrop-card-inner overflow-hidden">
                <div style={{ width: `${uploadState.percent}%` }} className="h-full bg-accent-primary transition-all"></div>
              </div>
              <button
                type="button"
                onClick={() => uploadAbortRef.current?.abort()}
                className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold cursor-pointer"
              >
                Cancelar envio
              </button>
            </div>
          )}

          {/* Painel: CLIPES & TRIM & FILTROS */}
          {(mobileTab === 'clips' || inspectorTab === 'clips') && (
            <div className={`${mobileTab === 'clips' ? 'block' : 'hidden'} md:block space-y-3 text-xs`}>
              {!isLockedApproved && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePickDesktopOrBrowserMedia()}
                    className="flex-1 py-2 px-3 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <span className="material-symbols-outlined text-[16px]">upload_file</span>
                    <span>Enviar Vídeo (até 250 MB)</span>
                  </button>
                </div>
              )}

              {/* Edição do Clipe Selecionado */}
              {selectedClip && !isLockedApproved && (
                <div className="pt-2 border-t border-border-subtle space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-fg truncate">
                      Clipe: {selectedClip.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        commitTimelineChange((prev) => ({
                          ...prev,
                          clips: prev.clips.filter((c) => c.id !== selectedClip.id),
                        }));
                        setSelectedClipId(null);
                      }}
                      className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold cursor-pointer"
                    >
                      Remover
                    </button>
                  </div>

                  {/* Trim In / Trim Out com validação estrita trimIn < trimOut */}
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-fg-muted block">Entrada (s)</span>
                      <input
                        type="number"
                        step="0.1"
                        min={0}
                        max={Math.max(0, selectedClip.trimOutSec - 0.1)}
                        value={selectedClip.trimInSec}
                        onChange={(e) =>
                          handleUpdateClipTrim(
                            selectedClip.id,
                            Number(e.target.value),
                            selectedClip.trimOutSec
                          )
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-border-subtle bg-app text-fg font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-fg-muted block">
                        Saída (máx {selectedClip.durationSec.toFixed(1)}s)
                      </span>
                      <input
                        type="number"
                        step="0.1"
                        min={selectedClip.trimInSec + 0.1}
                        max={selectedClip.durationSec}
                        value={selectedClip.trimOutSec}
                        onChange={(e) =>
                          handleUpdateClipTrim(
                            selectedClip.id,
                            selectedClip.trimInSec,
                            Number(e.target.value)
                          )
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-border-subtle bg-app text-fg font-mono"
                      />
                    </label>
                  </div>

                  {/* Velocidade & Volume */}
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-fg-muted block">Velocidade</span>
                      <select
                        value={selectedClip.speed}
                        onChange={(e) => {
                          const speed = Number(e.target.value);
                          if (videoElRef.current && selectedClip.id === activeClipId) {
                            videoElRef.current.playbackRate = speed;
                          }
                          commitTimelineChange((prev) => ({
                            ...prev,
                            clips: prev.clips.map((c) =>
                              c.id === selectedClip.id ? { ...c, speed } : c
                            ),
                          }));
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-border-subtle bg-app text-fg"
                      >
                        {[0.5, 0.75, 1, 1.25, 1.5, 2].map((sp) => (
                          <option key={sp} value={sp}>
                            {sp}x
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-fg-muted block">
                        Volume ({Math.round(selectedClip.volume * 100)}%)
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={selectedClip.volume}
                        onChange={(e) => {
                          const volume = Number(e.target.value);
                          if (videoElRef.current && selectedClip.id === activeClipId) {
                            videoElRef.current.volume = volume;
                          }
                          commitTimelineChange((prev) => ({
                            ...prev,
                            clips: prev.clips.map((c) =>
                              c.id === selectedClip.id ? { ...c, volume } : c
                            ),
                          }));
                        }}
                        className="w-full accent-accent-primary"
                      />
                    </label>
                  </div>

                  {/* Filtros Visuais */}
                  <div className="space-y-1.5">
                    <span className="text-[11px] text-fg-muted block">Filtro de cor</span>
                    <div className="flex flex-wrap gap-1">
                      {FILTER_PRESET_LABELS.map((fp) => (
                        <button
                          key={fp.id}
                          type="button"
                          onClick={() =>
                            commitTimelineChange((prev) => ({
                              ...prev,
                              clips: prev.clips.map((c) =>
                                c.id === selectedClip.id
                                  ? { ...c, filters: { ...c.filters, preset: fp.id } }
                                  : c
                              ),
                            }))
                          }
                          className={`px-2 py-1 rounded-lg border text-[11px] cursor-pointer ${
                            selectedClip.filters.preset === fp.id
                              ? 'border-accent-primary bg-accent-primary text-on-accent-primary font-bold'
                              : 'border-border-subtle text-fg-secondary hover:bg-surface-hover'
                          }`}
                        >
                          {fp.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Vídeos já disponíveis em 3 - Comunicação/Vídeos/brutos */}
              <div className="pt-2 border-t border-border-subtle space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-fg-secondary">
                    Vídeos Brutos no Drive ({rawDriveVideos.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadDriveAssets()}
                    className="text-[11px] text-[var(--accent-primary-text)] font-semibold cursor-pointer"
                  >
                    {driveLoading ? 'Atualizando...' : 'Atualizar'}
                  </button>
                </div>
                {edgeOffline && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400">
                    Servidor Edge offline: mostrando índice em cache.
                  </p>
                )}
                {rawDriveVideos.length === 0 ? (
                  <p className="text-[11px] text-fg-muted">
                    Nenhum vídeo encontrado em {ORG_DRIVE_PATHS.COMM_VIDEOS_RAW}.
                  </p>
                ) : (
                  <div className="divide-y divide-border-subtle max-h-44 overflow-y-auto">
                    {rawDriveVideos.map((f) => (
                      <div key={f.path} className="py-1.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="block truncate font-semibold text-fg">
                            {f.displayName || f.name}
                          </span>
                          {f.sizeBytes ? (
                            <span className="text-[10px] font-mono text-fg-muted">
                              {formatMb(f.sizeBytes)}
                            </span>
                          ) : null}
                        </div>
                        {!isLockedApproved && (
                          <button
                            type="button"
                            onClick={() => void handleImportDriveVideo(f)}
                            className="px-2.5 py-1 rounded-lg border border-border-subtle hover:bg-surface-hover font-bold shrink-0 cursor-pointer"
                          >
                            + Adicionar
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Painel: BANCO DE MÚSICAS & ÁUDIO */}
          {(mobileTab === 'audio' || inspectorTab === 'audio') && (
            <div className={`${mobileTab === 'audio' ? 'block' : 'hidden'} md:block space-y-3 text-xs`}>
              {!isLockedApproved && (
                <StudioVideoVoiceAndAssets
                  userId={currentUserId || ''}
                  projectId={project.id}
                  orgSlug={project.organization_id ?? undefined}
                  callbacks={voiceCallbacks}
                  getStartSec={() => playheadStoreRef.current.getSnapshot().currentTimeSec}
                  validateV2OverlayAllowed={videoNleEngine.validateV2OverlayAllowed}
                  env={{
                    isSimple,
                    isDesktopApp: Boolean(capabilities?.electronFfmpegAvailable),
                    isMobileViewport: false,
                  }}
                  roteiroMarkdown={roteiroMarkdown}
                  activeSection="audio"
                />
              )}
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-fg block">Banco de Músicas da Organização</span>
                  <span className="text-[10px] text-fg-muted block">
                    {ORG_DRIVE_PATHS.COMM_MUSIC_AUDIO_BANK}
                  </span>
                </div>
                {!isLockedApproved && (
                  <button
                    type="button"
                    onClick={() => {
                      const inp = document.createElement('input');
                      inp.type = 'file';
                      inp.accept = 'audio/*';
                      inp.onchange = () => {
                        const f = inp.files?.[0];
                        if (f) void handleUploadAudioToMusicBank(f);
                      };
                      inp.click();
                    }}
                    className="px-2.5 py-1 rounded-lg border border-border-subtle hover:bg-surface-hover font-semibold cursor-pointer shrink-0"
                  >
                    + Subir Áudio
                  </button>
                )}
              </div>

              {/* Trilhas ativas na timeline */}
              {timeline.audioTracks.length > 0 && (
                <div className="space-y-2 border-y border-border-subtle py-2">
                  <span className="text-[11px] font-bold text-fg-secondary block">
                    Trilhas na Timeline
                  </span>
                  {timeline.audioTracks.map((tr) => (
                    <div key={tr.id} className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-fg truncate">{tr.label}</span>
                        {!isLockedApproved && (
                          <button
                            type="button"
                            onClick={() =>
                              commitTimelineChange((prev) => ({
                                ...prev,
                                audioTracks: prev.audioTracks.filter((a) => a.id !== tr.id),
                              }))
                            }
                            className="text-[11px] text-rose-600 dark:text-rose-400 cursor-pointer"
                          >
                            Remover
                          </button>
                        )}
                      </div>
                      <label className="flex items-center gap-2 text-[11px] text-fg-muted">
                        <span>Vol: {Math.round(tr.volume * 100)}%</span>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          disabled={isLockedApproved}
                          value={tr.volume}
                          onChange={(e) => {
                            const volume = Number(e.target.value);
                            commitTimelineChange((prev) => ({
                              ...prev,
                              audioTracks: prev.audioTracks.map((a) =>
                                a.id === tr.id ? { ...a, volume } : a
                              ),
                            }));
                          }}
                          className="flex-1 accent-accent-primary"
                        />
                      </label>
                    </div>
                  ))}
                </div>
              )}

              {/* Lista do Banco de Músicas */}
              {musicBankFiles.length === 0 ? (
                <p className="text-[11px] text-fg-muted">
                  Nenhuma música encontrada em {ORG_DRIVE_PATHS.COMM_MUSIC_AUDIO_BANK}. Envie MP3/WAV/M4A acima.
                </p>
              ) : (
                <div className="divide-y divide-border-subtle max-h-56 overflow-y-auto">
                  {musicBankFiles.map((f) => (
                    <div key={f.path} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-fg">{f.displayName || f.name}</span>
                      {!isLockedApproved && (
                        <button
                          type="button"
                          onClick={() => void handleAddMusicBankTrack(f)}
                          className="px-2.5 py-1 rounded-lg bg-accent-secondary text-on-accent-secondary font-bold shrink-0 cursor-pointer"
                        >
                          Usar trilha
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Painel: LEGENDAS */}
          {(mobileTab === 'subtitles' || inspectorTab === 'subtitles') && (
            <div
              className={`${mobileTab === 'subtitles' ? 'block' : 'hidden'} ${
                inspectorTab === 'subtitles' ? 'md:block' : 'md:hidden'
              } space-y-3 text-xs`}
            >
              {!isLockedApproved && (
                <form onSubmit={handleAddSubtitleCue} className="space-y-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] text-fg-muted block">
                      Nova legenda no cursor atual
                    </span>
                    <textarea
                      rows={2}
                      value={newSubText}
                      onChange={(e) => setNewSubText(e.target.value)}
                      placeholder="Ex.: Observe a refração da luz no prisma..."
                      className="w-full px-2.5 py-1.5 rounded-lg border border-border-subtle bg-app text-fg"
                    />
                  </label>
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[11px] text-fg-muted">
                      <span>Duração (s):</span>
                      <input
                        type="number"
                        min={0.5}
                        max={30}
                        step={0.5}
                        value={newSubDuration}
                        onChange={(e) => setNewSubDuration(Number(e.target.value) || 3)}
                        className="w-16 px-2 py-1 rounded-lg border border-border-subtle bg-app text-fg font-mono"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={!newSubText.trim()}
                      className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-40"
                    >
                      + Inserir Legenda
                    </button>
                  </div>
                </form>
              )}

              {timeline.subtitles.length === 0 ? (
                <p className="text-[11px] text-fg-muted">Nenhuma legenda cadastrada ainda.</p>
              ) : (
                <div className="divide-y divide-border-subtle max-h-48 overflow-y-auto">
                  {timeline.subtitles.map((cue) => (
                    <div key={cue.id} className="py-1.5 flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => seekTimelineTo(cue.startSec, false)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <span className="text-[10px] font-mono text-[var(--accent-primary-text)] block">
                          {formatTimecode(cue.startSec)} → {formatTimecode(cue.endSec)}
                        </span>
                        <span className="text-fg block">{cue.text}</span>
                      </button>
                      {!isLockedApproved && (
                        <button
                          type="button"
                          onClick={() =>
                            commitTimelineChange((prev) => ({
                              ...prev,
                              subtitles: prev.subtitles.filter((s) => s.id !== cue.id),
                            }))
                          }
                          className="text-[11px] text-rose-600 dark:text-rose-400 cursor-pointer shrink-0"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {!isLockedApproved && (
                <StudioVideoTranscriptionPanel
                  initialCues={timeline.subtitles}
                  roteiroMarkdown={roteiroMarkdown || project.objectives_markdown || ''}
                  glossaryTerms={glossaryTerms}
                  readOnly={isLockedApproved}
                  onCuesChange={(nextCues) =>
                    commitTimelineChange((prev) => ({
                      ...prev,
                      subtitles: nextCues.map((c) => ({
                        id: c.id,
                        startSec: c.startSec,
                        endSec: c.endSec,
                        text: c.text,
                      })),
                    }))
                  }
                  onSeekTimestamp={(sec) => seekTimelineTo(sec, false)}
                  onCreateTimestampComment={async (sec, suggestedBody) => {
                    const body = (suggestedBody || `Nota no segundo ${sec.toFixed(1)}s`).trim();
                    const res = await adapter.docs.comment({
                      projectId: project.id,
                      anchorType: 'video_timestamp',
                      videoTimestampSec: sec,
                      bodyMarkdown: body,
                    });
                    if (res.ok) {
                      setNotice(`Comentário registrado no timestamp ${formatTimecode(sec)}.`);
                      await onRefresh?.();
                    } else {
                      setErrorMsg(res.error || 'Erro ao comentar timestamp.');
                    }
                  }}
                />
              )}
            </div>
          )}

          {/* Painel: EXPORTAÇÃO ADAPTATIVA */}
          {(mobileTab === 'export' || inspectorTab === 'export') && (
            <div
              className={`${mobileTab === 'export' ? 'block' : 'hidden'} ${
                inspectorTab === 'export' ? 'md:block' : 'md:hidden'
              } space-y-3 text-xs pt-2 md:pt-0 border-t md:border-t-0 border-border-subtle`}
            >
              {exporting && (
                <div className="py-2.5 border-y border-border-subtle space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-fg truncate">
                      {exportLabel || 'Exportando vídeo...'}
                    </span>
                    <span className="font-mono font-bold text-[var(--accent-primary-text)]">
                      {exportProgress}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full backdrop-card-inner overflow-hidden">
                    <div style={{ width: `${exportProgress}%` }} className="h-full bg-accent-primary transition-all"></div>
                  </div>
                  <button
                    type="button"
                    onClick={() => exportAbortRef.current?.abort()}
                    className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold cursor-pointer"
                  >
                    Cancelar exportação
                  </button>
                </div>
              )}

              <div className="space-y-2">
                {preferWebmForAudio && (
                  <div
                    role="status"
                    className="px-2.5 py-2 rounded-lg border border-amber-500/40 backdrop-card-inner text-[11px] text-fg"
                  >
                    {isSimple
                      ? 'Seu projeto tem áudio e este navegador mantém o som completo salvando no formato WebM.'
                      : 'Navegador sem AudioEncoder AAC (mp4a.40.2): o projeto possui áudio. Use WebM para exportar com som ou FFmpeg Desktop para MP4 com áudio.'}
                  </div>
                )}

                <button
                  type="button"
                  disabled={!timeline.clips.length || exporting}
                  onClick={() => void handleExportVideo(preferWebmForAudio ? 'webm' : 'auto', false)}
                  className="w-full py-2.5 px-3 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-40"
                >
                  {isSimple
                    ? preferWebmForAudio
                      ? 'Salvar vídeo com áudio (WebM)'
                      : capabilities?.electronFfmpegAvailable || capabilities?.h264Supported
                        ? 'Salvar vídeo (MP4)'
                        : 'Salvar vídeo (WebM)'
                    : capabilities?.electronFfmpegAvailable
                      ? 'Exportar MP4 (FFmpeg Desktop)'
                      : preferWebmForAudio
                        ? 'Exportar com áudio (WebM)'
                        : capabilities?.h264Supported
                          ? 'Exportar MP4 (WebCodecs + OPFS)'
                          : 'Exportar Vídeo (WebM)'}
                </button>

                {capabilities?.mediaRecorderWebmSupported &&
                  (capabilities.electronFfmpegAvailable || capabilities.h264Supported) && (
                    <button
                      type="button"
                      disabled={!timeline.clips.length || exporting}
                      onClick={() => void handleExportVideo(preferWebmForAudio ? 'auto' : 'webm', false)}
                      className="w-full py-2 px-3 rounded-xl border border-border-subtle hover:bg-surface-hover font-semibold text-fg cursor-pointer disabled:opacity-40"
                    >
                      {preferWebmForAudio
                        ? isSimple
                          ? 'Salvar em MP4 (sem som)'
                          : 'Exportar MP4 sem áudio (WebCodecs)'
                        : 'Exportar em WebM (Compatibilidade Universal)'}
                    </button>
                  )}

                {project.organization_id && (
                  <button
                    type="button"
                    disabled={!timeline.clips.length || exporting}
                    onClick={() => void handleExportVideo('auto', true)}
                    className="w-full py-2 px-3 rounded-xl border border-accent-secondary text-[var(--accent-secondary-text)] hover:bg-surface-hover font-bold cursor-pointer disabled:opacity-40"
                  >
                    {isLockedApproved
                      ? 'Salvar MP4/WebM Final no Drive (Vídeos)'
                      : 'Enviar Render WIP para Vídeos Brutos (Drive)'}
                  </button>
                )}

                <p className="text-[11px] text-fg-muted">
                  {isSimple
                    ? isLockedApproved
                      ? 'Projeto aprovado: entrega liberada para a pasta oficial de Vídeos.'
                      : 'Os rascunhos são salvos em Vídeos Brutos até a aprovação final.'
                    : isLockedApproved
                      ? 'Projeto homologado: entrega liberada para a pasta oficial 3 - Comunicação/Vídeos (P7-A).'
                      : `Pasta oficial ${ORG_DRIVE_PATHS.COMM_VIDEOS} bloqueada antes da aprovação final (P7-A); rascunhos vão para ${ORG_DRIVE_PATHS.COMM_VIDEOS_RAW}.`}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
