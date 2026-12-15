import JSZip from 'jszip';
import type { AppTheme, TavoThemeConfig } from '../types/tavern';

export function argbIntToCss(argb?: number | null): string | undefined {
  if (typeof argb !== 'number' || Number.isNaN(argb)) return undefined;
  const unsigned = argb >>> 0;
  const a = ((unsigned >>> 24) & 0xff) / 255;
  const r = (unsigned >>> 16) & 0xff;
  const g = (unsigned >>> 8) & 0xff;
  const b = unsigned & 0xff;
  if (a === 0) return 'transparent';
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
}

async function resizeImageBlobToDataUrl(blob: Blob, maxWidth = 1440): Promise<string> {
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, maxWidth / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      return canvas.toDataURL('image/webp', 0.85);
    }
    bitmap.close();
  } catch {
    // 回退
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => resolve('');
    reader.readAsDataURL(blob);
  });
}

function findZipEntry(zip: JSZip, targetPath: string): JSZip.JSZipObject | null {
  const clean = targetPath.replace(/^theme\//i, '').replace(/^\/+/, '');
  const direct = zip.file(clean) || zip.file(targetPath);
  if (direct) return direct;
  const lower = clean.toLowerCase();
  for (const [k, v] of Object.entries(zip.files)) {
    if (!v.dir && k.toLowerCase().endsWith(lower)) {
      return v;
    }
  }
  return null;
}

export async function parseThemeArchive(
  data: Blob | ArrayBuffer,
  fallbackName = '自定义主题',
  presetId?: string
): Promise<AppTheme> {
  const zip = await JSZip.loadAsync(data);
  const themeJsonEntry = findZipEntry(zip, 'theme.json');
  if (!themeJsonEntry) {
    throw new Error('主题包内未找到 theme.json');
  }
  const configText = await themeJsonEntry.async('text');
  const config = JSON.parse(configText) as TavoThemeConfig;

  let customCss = typeof config.custom_css === 'string' ? config.custom_css : '';
  if (!customCss.trim()) {
    const cssEntry = findZipEntry(zip, 'custom.css');
    if (cssEntry) {
      customCss = await cssEntry.async('text');
    }
  }

  let backgroundDataUrl: string | undefined;
  const bgPath = config.background?.image || 'assets/background.png';
  const bgEntry = bgPath ? findZipEntry(zip, bgPath) : null;
  if (bgEntry) {
    const blob = await bgEntry.async('blob');
    backgroundDataUrl = await resizeImageBlobToDataUrl(blob, 1600);
  }

  let coverDataUrl: string | undefined;
  const coverPath = 'assets/cover.png';
  const coverEntry = findZipEntry(zip, coverPath);
  if (coverEntry) {
    const blob = await coverEntry.async('blob');
    coverDataUrl = await resizeImageBlobToDataUrl(blob, 480);
  }

  const name = (config.name || fallbackName.replace(/\.thm$/i, '')).trim() || '未命名主题';

  return {
    id: presetId || `thm-${crypto.randomUUID()}`,
    name,
    config,
    customCss,
    backgroundDataUrl,
    coverDataUrl,
    importedAt: Date.now(),
  };
}

/**
 * 将 custom_css 作用域限定在 #tav-chat-stage 内，避免破坏左侧栏与设置弹窗的可读性
 */
export function scopeThemeCustomCss(rawCss: string): string {
  if (!rawCss || !rawCss.trim()) return '';
  // 把全局 html, body 或单独的 html / body 映射到 #tav-chat-stage
  return rawCss
    .replace(/(^|[},;\s])html\s*,\s*body(?=[,\s{])/gm, '$1#tav-chat-stage')
    .replace(/(^|[},;\s])body(?=[,\s{])/gm, '$1#tav-chat-stage')
    .replace(/(^|[},;\s])html(?=[,\s{])/gm, '$1#tav-chat-stage')
    // 移除作者主题里硬编码的装饰性 ::after 假字数（如果有需要也可保留，这里避免误导用户字数）
    .replace(/\.tav-speaker-name::after\s*\{[^}]*\}/g, '')
    .replace(/\.tav-bubble::before\s*\{[^}]*\}/g, '');
}
