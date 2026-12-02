// Este programa é um software livre (Licença AGPLv3)
'use client';

export interface HubDualWriteUploadResult {
  primaryUrl: string;
  primaryProvider: 'cloudinary' | 'firestick';
  backupUrl: string | null;
  mirrorStatus: 'synced' | 'pending' | 'primary_only';
  warning?: string;
}

export interface HubDualWriteOptions {
  file: File;
  orgSlug: string;
  projectId?: string | null;
  resourceType?: 'image' | 'video' | 'raw' | 'auto';
  onProgress?: (percent: number, phase: string) => void;
  getMediaSignature?: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
  uploadChunked?: (input: {
    file: File;
    folderPath: string;
    ticket: string;
    serverUrl: string;
    overwrite?: boolean;
    maxChunkSizeBytes?: number;
  }) => Promise<{ item?: { relativePath: string; name?: string } }>;
}

function inferResourceType(file: File, explicit?: string): 'image' | 'video' | 'raw' | 'auto' {
  if (explicit && explicit !== 'auto') {
    if (explicit === 'image' || explicit === 'video' || explicit === 'raw') return explicit;
  }
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'video';
  if (
    mime === 'application/pdf' ||
    name.endsWith('.pdf') ||
    name.endsWith('.glb') ||
    name.endsWith('.gltf')
  ) {
    return 'raw';
  }
  return 'auto';
}

function uploadToCloudinaryWithProgress(
  uploadUrl: string,
  formData: FormData,
  onProgress?: (percent: number) => void
): Promise<{ secure_url?: string; public_id?: string; bytes?: number }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', uploadUrl);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress?.(Math.min(95, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300 && json.secure_url) {
          resolve(json);
        } else {
          reject(new Error(json?.error?.message || `Cloudinary erro ${xhr.status}`));
        }
      } catch {
        reject(new Error(`Cloudinary resposta inválida (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error('Falha de rede no upload direto para o Cloudinary.'));
    xhr.send(formData);
  });
}

async function defaultCallMediaSignature(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch('/api/studio/hub-media-signature', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

/**
 * Dual-Write direto do navegador (`V3-Q4`):
 * 1) Solicita assinatura via `getMediaSignature` (ou fallback `POST /api/studio/hub-media-signature`)
 * 2) Envia direto Browser -> Cloudinary (tag `studio_draft_pending`, até 250 MB)
 *    + Browser -> Edge via `uploadChunked` em paralelo quando disponível
 * 3) Registra o par em `public.media_storage_mirrors` do HUB LabDiv
 */
export async function uploadHubMediaDualWrite(
  options: HubDualWriteOptions
): Promise<HubDualWriteUploadResult> {
  const { file, orgSlug, projectId, onProgress, getMediaSignature, uploadChunked } = options;
  const resourceType = inferResourceType(file, options.resourceType);

  if (file.size > 250 * 1024 * 1024) {
    throw new Error('O arquivo excede o limite de 250 MB.');
  }

  onProgress?.(5, 'Assinando upload seguro...');

  const callSignature = getMediaSignature || defaultCallMediaSignature;
  const signData = await callSignature({
    action: 'sign',
    orgSlug,
    projectId: projectId || null,
    resourceType,
    fileName: file.name,
    fileSize: file.size,
    mimeType: file.type,
  });

  if (!signData?.ok || !signData?.cloudinary) {
    throw new Error(String(signData?.error || 'Falha ao assinar upload para o HUB.'));
  }

  const cld = signData.cloudinary as {
    cloudName: string;
    apiKey: string;
    signature: string;
    timestamp: number;
    folder: string;
    tags: string;
    uploadUrl: string;
  };
  const edge = signData.edge as {
    serverUrl: string;
    ticket: string;
    folderPath: string;
  } | null;

  const cldForm = new FormData();
  cldForm.append('file', file);
  cldForm.append('api_key', cld.apiKey);
  cldForm.append('timestamp', String(cld.timestamp));
  cldForm.append('signature', cld.signature);
  cldForm.append('folder', cld.folder);
  cldForm.append('tags', cld.tags);

  onProgress?.(10, 'Enviando para Cloudinary & Edge...');

  const cldPromise = uploadToCloudinaryWithProgress(cld.uploadUrl, cldForm, (pct) => {
    onProgress?.(Math.max(10, pct), 'Enviando mídia...');
  });

  const edgePromise =
    edge?.ticket && edge?.serverUrl && uploadChunked
      ? uploadChunked({
          file,
          folderPath: edge.folderPath,
          ticket: edge.ticket,
          serverUrl: edge.serverUrl,
          overwrite: true,
          maxChunkSizeBytes: 8 * 1024 * 1024,
        })
      : Promise.reject(new Error('Edge não configurado'));

  const [cldResult, edgeResult] = await Promise.allSettled([cldPromise, edgePromise]);

  const cldUrl =
    cldResult.status === 'fulfilled' ? cldResult.value.secure_url || null : null;
  const edgeItem =
    edgeResult.status === 'fulfilled' ? edgeResult.value.item || null : null;
  const edgeRelPath = edgeItem?.relativePath || (edge ? `${edge.folderPath}/${file.name}` : null);
  const edgeBackupRef =
    edgeItem && edge?.serverUrl
      ? `${edge.serverUrl}/api/tenant/stream?path=${encodeURIComponent(edgeItem.relativePath)}`
      : null;

  if (!cldUrl && !edgeBackupRef) {
    const cldErr =
      cldResult.status === 'rejected'
        ? cldResult.reason instanceof Error
          ? cldResult.reason.message
          : String(cldResult.reason)
        : 'Cloudinary indisponível';
    throw new Error(`Falha no upload de mídia: ${cldErr}`);
  }

  const primaryUrl = cldUrl || edgeBackupRef!;
  const primaryProvider: 'cloudinary' | 'firestick' = cldUrl ? 'cloudinary' : 'firestick';
  const backupUrl = cldUrl ? edgeBackupRef : null;

  onProgress?.(98, 'Registrando espelho no HUB...');

  const regJson = await callSignature({
    action: 'register_mirror',
    orgSlug,
    projectId: projectId || null,
    primaryUrl,
    primaryProvider,
    backupUrl,
    firestickFilename: edgeItem?.name || file.name,
    mimeType: file.type || 'application/octet-stream',
    sizeBytes: file.size,
    edgeRelativePath: edgeItem ? edgeRelPath : null,
    fileName: file.name,
  }).catch(() => ({} as Record<string, unknown>));

  onProgress?.(100, 'Concluído');

  return {
    primaryUrl,
    primaryProvider,
    backupUrl,
    mirrorStatus: (regJson.mirrorStatus as 'synced' | 'pending' | 'primary_only') || (backupUrl ? 'synced' : 'pending'),
    warning: typeof regJson.warning === 'string' ? regJson.warning : undefined,
  };
}
