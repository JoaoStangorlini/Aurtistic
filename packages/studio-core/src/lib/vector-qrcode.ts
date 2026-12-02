// Este programa é um software livre (Licença AGPLv3)
// Gerador vetorial puro de QR Code com importação lazy de `qrcode`

export interface VectorQrOptions {
  ecc?: 'L' | 'M' | 'Q' | 'H';
  fgColor?: string;
  bgColor?: string;
  sizePx?: number;
}

export interface VectorQrResult {
  svg: string;
  pathData: string;
  viewBoxSize: number;
}

function sanitizeColor(color: string | undefined, fallback: string): string {
  const raw = String(color || '').trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(raw) || raw === 'transparent') {
    return raw;
  }
  return fallback;
}

/**
 * Gera um QR Code vetorial puro (<path>) usando importação lazy de `qrcode`.
 * Compatível com Illustrator/Figma e exportação headless.
 */
export async function generateVectorQrPath(
  text: string,
  options?: VectorQrOptions
): Promise<VectorQrResult> {
  const payload = String(text || 'https://aurtistic.com').trim() || 'https://aurtistic.com';
  const ecc = options?.ecc ?? 'M';
  const fgColor = sanitizeColor(options?.fgColor, '#000000');
  const bgColor = sanitizeColor(options?.bgColor, '#ffffff');
  const sizePx = Math.max(16, Math.round(options?.sizePx ?? 160));

  const qrModule = await import('qrcode');
  const QRCode = qrModule.default ?? qrModule;

  const rawSvg = await QRCode.toString(payload, {
    type: 'svg',
    errorCorrectionLevel: ecc,
    margin: 1,
    color: {
      dark: fgColor,
      light: bgColor === 'transparent' ? '#00000000' : bgColor,
    },
  });

  const vbMatch = /viewBox="0\s+0\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)"/i.exec(rawSvg);
  const viewBoxSize = vbMatch ? Math.max(1, Number(vbMatch[1])) : 33;

  // `qrcode` emite um <path fill="bg" d="M0 0hN..."/> seguido de <path stroke="fg" d="..."/>
  const strokePathMatch = /<path[^>]*\bstroke=["'][^"']+["'][^>]*\bd=["']([^"']+)["']/i.exec(rawSvg)
    || /<path[^>]*\bd=["']([^"']+)["'][^>]*\bstroke=["'][^"']+["']/i.exec(rawSvg);

  let pathData = strokePathMatch ? strokePathMatch[1] : '';
  if (!pathData) {
    const allPaths = Array.from(rawSvg.matchAll(/<path[^>]*\bd=["']([^"']+)["']/gi));
    if (allPaths.length >= 2) {
      pathData = allPaths[allPaths.length - 1][1];
    } else if (allPaths.length === 1) {
      pathData = allPaths[0][1];
    }
  }

  const bgRect =
    bgColor === 'transparent'
      ? ''
      : `<rect x="0" y="0" width="${viewBoxSize}" height="${viewBoxSize}" fill="${bgColor}" />`;

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${viewBoxSize} ${viewBoxSize}" shape-rendering="crispEdges">` +
    bgRect +
    `<path d="${pathData}" stroke="${fgColor}" stroke-width="1" fill="none" />` +
    `</svg>`;

  return {
    svg,
    pathData,
    viewBoxSize,
  };
}
