// Este programa é um software livre (Licença AGPLv3)
import { dialog, ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  AuthorizedPathsRegistry,
  assertTrustedIpcSender,
  isAllowedLanUrl,
} from './security';
import type { DesktopCredentialStore } from './credentials';
import type { DesktopTransferEngine } from './transfer-engine';
import type { DesktopScheduler } from './scheduler';
import type { SyncMirrorCoordinator } from './sync-mirror';
import {
  detectFfmpegBinary,
  exportVideoWithFfmpeg,
  type FfmpegExportRequest,
} from './video-export-ffmpeg';

const MAX_STAGE_TEMP_MEDIA_BYTES = 100 * 1024 * 1024;

function sanitizeStageFilename(rawName: string, mimeType: string): string {
  const base = path.basename(String(rawName || 'media')).replace(/[^a-zA-Z0-9._-]/g, '-');
  if (base && !base.startsWith('.') && base !== '.' && base !== '..') {
    return base;
  }
  const ext = mimeType.includes('png')
    ? '.png'
    : mimeType.includes('jpeg') || mimeType.includes('jpg')
      ? '.jpg'
      : mimeType.includes('webp')
        ? '.webp'
        : mimeType.includes('webm')
          ? '.webm'
          : mimeType.includes('wav')
            ? '.wav'
            : '.bin';
  return `staged-media${ext}`;
}

export function validateFfmpegExportIpcPayload(
  input: Omit<FfmpegExportRequest, 'outputFilePath'> | null | undefined,
  authorizedPaths: AuthorizedPathsRegistry
): void {
  if (!input || typeof input !== 'object') {
    throw new Error('Payload de exportação FFmpeg inválido.');
  }
  const checkSourceList = (
    items: Array<{ id?: string; label?: string; localFilePath?: string; streamUrl?: string }> | undefined,
    groupName: string
  ) => {
    if (!Array.isArray(items)) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || typeof item !== 'object') continue;
      const tag = item.label || item.id || `${groupName}[${i}]`;
      if (typeof item.streamUrl === 'string' && /^blob:/i.test(item.streamUrl.trim())) {
        throw new Error(`URL blob: rejeitada pelo IPC em ${tag}.`);
      }
      if (typeof item.localFilePath === 'string') {
        const rawPath = item.localFilePath.trim();
        if (/^blob:/i.test(rawPath)) {
          throw new Error(`URL blob: rejeitada pelo IPC em ${tag}.`);
        }
        if (rawPath.includes('\0') || /(^|[\\/])\.\.([\\/]|$)/.test(rawPath)) {
          throw new Error(`Path traversal bloqueado pelo IPC em ${tag}.`);
        }
        authorizedPaths.assertAuthorizedPath(rawPath, `exportação FFmpeg (${tag})`);
      }
    }
  };
  checkSourceList(input.clips, 'clips');
  checkSourceList(input.overlays, 'overlays');
  checkSourceList(input.audioTracks, 'audioTracks');
}

export function registerDesktopIpcHandlers(deps: {
  isPackaged: boolean;
  getMainWindow: () => BrowserWindow | null;
  authorizedPaths: AuthorizedPathsRegistry;
  credentials: DesktopCredentialStore;
  transfers: DesktopTransferEngine;
  syncMirror: SyncMirrorCoordinator;
  scheduler: DesktopScheduler;
  onTrayRefresh: () => void;
}): void {
  const secOpts = { isPackaged: deps.isPackaged, allowDev: !deps.isPackaged };

  ipcMain.handle('aurtistic:probeLan', async (event, url: string) => {
    assertTrustedIpcSender(event, secOpts);
    if (!isAllowedLanUrl(url)) return { reachable: false };
    return deps.transfers.probeLan(url);
  });

  ipcMain.handle('aurtistic:getCredentialStatus', async (event) => {
    assertTrustedIpcSender(event, secOpts);
    return deps.credentials.getSecurityStatus();
  });

  ipcMain.handle(
    'aurtistic:saveCredential',
    async (event, input: { scopeKey: string; tokenId: string; secret: string }) => {
      assertTrustedIpcSender(event, secOpts);
      await deps.credentials.saveCredential(input.scopeKey, input.tokenId, input.secret);
      return { ok: true };
    }
  );

  ipcMain.handle('aurtistic:clearCredential', async (event, scopeKey: string) => {
    assertTrustedIpcSender(event, secOpts);
    await deps.credentials.clearCredential(scopeKey);
    return { ok: true };
  });

  ipcMain.handle('aurtistic:selectUploadFiles', async (event) => {
    assertTrustedIpcSender(event, secOpts);
    const win = deps.getMainWindow();
    const openOpts: Electron.OpenDialogOptions = {
      title: 'Selecionar arquivos para envio',
      properties: ['openFile', 'multiSelections'],
    };
    const res = win ? await dialog.showOpenDialog(win, openOpts) : await dialog.showOpenDialog(openOpts);
    if (res.canceled) return [];
    for (const f of res.filePaths) {
      deps.authorizedPaths.addAuthorizedFile(f);
    }
    return res.filePaths;
  });

  ipcMain.handle(
    'aurtistic:selectMirrorFolder',
    async (
      event,
      input: {
        remoteFolder: string;
        scopeKey: string;
        remoteServerUrl: string;
        lanServerUrl?: string;
      }
    ) => {
      assertTrustedIpcSender(event, secOpts);
      const win = deps.getMainWindow();
      const openOpts: Electron.OpenDialogOptions = {
        title: 'Escolher pasta local para espelhamento',
        properties: ['openDirectory', 'createDirectory'],
      };
      const res = win ? await dialog.showOpenDialog(win, openOpts) : await dialog.showOpenDialog(openOpts);
      if (res.canceled || !res.filePaths[0]) return null;
      const localDir = res.filePaths[0];
      deps.authorizedPaths.addAuthorizedDir(localDir);
      return deps.syncMirror.addFolder({
        localDir,
        remoteFolder: input.remoteFolder,
        scopeKey: input.scopeKey || 'personal',
        remoteServerUrl: input.remoteServerUrl,
        lanServerUrl: input.lanServerUrl,
      });
    }
  );

  ipcMain.handle('aurtistic:listMirrorFolders', async (event) => {
    assertTrustedIpcSender(event, secOpts);
    return deps.syncMirror.listFolders();
  });

  ipcMain.handle('aurtistic:removeMirrorFolder', async (event, id: string) => {
    assertTrustedIpcSender(event, secOpts);
    return { ok: await deps.syncMirror.removeFolder(id) };
  });

  ipcMain.handle('aurtistic:triggerMirrorSync', async (event, id: string) => {
    assertTrustedIpcSender(event, secOpts);
    return deps.syncMirror.syncFolderOnce(id);
  });

  ipcMain.handle('aurtistic:enqueueUpload', async (event, input) => {
    assertTrustedIpcSender(event, secOpts);
    const localPath = deps.authorizedPaths.assertAuthorizedPath(
      input.localPath || input.localUri,
      'upload'
    );
    await deps.transfers.enqueueUpload({
      id: input.id,
      scopeKey: input.credentialScopeKey || 'personal',
      remoteServerUrl: input.remoteServerUrl,
      lanServerUrl: input.lanServerUrl,
      relativePath: input.relativePath,
      localPath,
      overwrite: Boolean(input.overwrite),
    });
    deps.onTrayRefresh();
    return { ok: true };
  });

  ipcMain.handle('aurtistic:enqueueDownload', async (event, input) => {
    assertTrustedIpcSender(event, secOpts);
    const localPath = deps.authorizedPaths.assertAuthorizedPath(input.localPath, 'download');
    await deps.transfers.enqueueDownload({
      id: input.id,
      scopeKey: input.credentialScopeKey || 'personal',
      remoteServerUrl: input.remoteServerUrl,
      lanServerUrl: input.lanServerUrl,
      relativePath: input.relativePath,
      localPath,
      sizeBytes: input.sizeBytes,
    });
    deps.onTrayRefresh();
    return { ok: true };
  });

  ipcMain.handle('aurtistic:pauseTransfer', async (event, id: string) => {
    assertTrustedIpcSender(event, secOpts);
    const ok = await deps.transfers.pauseTransfer(id);
    deps.onTrayRefresh();
    return { ok };
  });

  ipcMain.handle('aurtistic:resumeTransfer', async (event, id: string) => {
    assertTrustedIpcSender(event, secOpts);
    const ok = await deps.transfers.resumeTransfer(id);
    deps.onTrayRefresh();
    return { ok };
  });

  ipcMain.handle('aurtistic:cancelTransfer', async (event, id: string) => {
    assertTrustedIpcSender(event, secOpts);
    const ok = await deps.transfers.cancelTransfer(id);
    deps.onTrayRefresh();
    return { ok };
  });

  ipcMain.handle('aurtistic:listTransfers', async (event) => {
    assertTrustedIpcSender(event, secOpts);
    return deps.transfers.listTransfers();
  });

  ipcMain.handle('aurtistic:syncAlarms', async (event, payload) => {
    assertTrustedIpcSender(event, secOpts);
    deps.scheduler.syncSelfCare(payload || {});
    return { ok: true };
  });

  ipcMain.handle('aurtistic:scheduleTaskNotifications', async (event, payload) => {
    assertTrustedIpcSender(event, secOpts);
    deps.scheduler.syncTasks(Array.isArray(payload) ? payload : []);
    return { ok: true };
  });

  ipcMain.handle('aurtistic:printLatexPdf', async (event, input?: { filename?: string }) => {
    assertTrustedIpcSender(event, secOpts);
    const win = deps.getMainWindow();
    const rawName = String(input?.filename || 'documento-latex.pdf')
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .replace(/\.pdf$/i, '');
    const suggestedName = `${rawName || 'documento-latex'}.pdf`;

    const pdfBuffer = await event.sender.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
    });

    const saveOpts: Electron.SaveDialogOptions = {
      title: 'Exportar PDF A4 Vetorial',
      defaultPath: path.basename(suggestedName),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    };
    const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { ok: false, canceled: true };
    }

    await fs.writeFile(res.filePath, pdfBuffer);
    return { ok: true, filePath: res.filePath };
  });

  ipcMain.handle('aurtistic:checkFfmpegAvailable', async (event) => {
    assertTrustedIpcSender(event, secOpts);
    return detectFfmpegBinary();
  });

  ipcMain.handle('aurtistic:selectVideoMediaFiles', async (event) => {
    assertTrustedIpcSender(event, secOpts);
    const win = deps.getMainWindow();
    const openOpts: Electron.OpenDialogOptions = {
      title: 'Selecionar vídeos ou áudios para o Studio',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Mídia (Vídeo/Áudio)',
          extensions: ['mp4', 'mov', 'webm', 'mkv', 'm4v', 'mp3', 'wav', 'm4a', 'ogg', 'aac'],
        },
      ],
    };
    const res = win ? await dialog.showOpenDialog(win, openOpts) : await dialog.showOpenDialog(openOpts);
    if (res.canceled) return [];
    for (const f of res.filePaths) {
      deps.authorizedPaths.addAuthorizedFile(f);
    }
    return res.filePaths;
  });

  ipcMain.handle(
    'aurtistic:stageTempMedia',
    async (
      event,
      input: { filename?: string; bytes?: Uint8Array | ArrayBuffer; mimeType?: string }
    ) => {
      assertTrustedIpcSender(event, secOpts);
      if (!input || !input.bytes) {
        return { ok: false, error: 'Bytes de mídia ausentes para staging.' };
      }
      const buf = Buffer.isBuffer(input.bytes)
        ? input.bytes
        : input.bytes instanceof ArrayBuffer
          ? Buffer.from(input.bytes)
          : ArrayBuffer.isView(input.bytes)
            ? Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength)
            : null;
      if (!buf || buf.byteLength === 0) {
        return { ok: false, error: 'Arquivo temporário vazio.' };
      }
      if (buf.byteLength > MAX_STAGE_TEMP_MEDIA_BYTES) {
        return { ok: false, error: 'Arquivo excede o limite de 100 MB para staging.' };
      }
      const safeName = sanitizeStageFilename(input.filename || '', String(input.mimeType || ''));
      const stageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aurtistic-stage-'));
      const filePath = path.join(stageDir, safeName);
      await fs.writeFile(filePath, buf);
      deps.authorizedPaths.addAuthorizedFile(filePath);
      return { ok: true, filePath };
    }
  );

  ipcMain.handle(
    'aurtistic:exportVideoFfmpeg',
    async (
      event,
      input: Omit<FfmpegExportRequest, 'outputFilePath'> & { suggestedFilename?: string }
    ) => {
      assertTrustedIpcSender(event, secOpts);
      validateFfmpegExportIpcPayload(input, deps.authorizedPaths);

      const ffmpegStatus = detectFfmpegBinary();
      if (!ffmpegStatus.available) {
        return {
          ok: false,
          error:
            'FFmpeg não encontrado no sistema. Instale o ffmpeg ou defina AURTISTIC_FFMPEG_PATH.',
        };
      }

      const win = deps.getMainWindow();
      const rawName = String(input?.suggestedFilename || 'video-studio.mp4')
        .replace(/[^a-zA-Z0-9._-]/g, '-')
        .replace(/\.mp4$/i, '');
      const suggestedName = `${rawName || 'video-studio'}.mp4`;

      const saveOpts: Electron.SaveDialogOptions = {
        title: 'Exportar Vídeo MP4 (FFmpeg)',
        defaultPath: path.basename(suggestedName),
        filters: [{ name: 'Vídeo MP4', extensions: ['mp4'] }],
      };
      const saveRes = win
        ? await dialog.showSaveDialog(win, saveOpts)
        : await dialog.showSaveDialog(saveOpts);
      if (saveRes.canceled || !saveRes.filePath) {
        return { ok: false, canceled: true };
      }

      deps.authorizedPaths.addAuthorizedFile(saveRes.filePath);
      return exportVideoWithFfmpeg(
        {
          outputFilePath: saveRes.filePath,
          width: input.width,
          height: input.height,
          fps: input.fps,
          bgBlurFill: input.bgBlurFill,
          autoDucking: input.autoDucking,
          clips: input.clips,
          overlays: input.overlays,
          textOverlays: input.textOverlays,
          transitions: input.transitions,
          audioTracks: input.audioTracks,
          subtitles: input.subtitles,
          styledSubtitles: input.styledSubtitles,
        },
        deps.authorizedPaths
      );
    }
  );
}
