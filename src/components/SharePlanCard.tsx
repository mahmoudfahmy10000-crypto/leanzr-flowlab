/**
 * The shift plan as a card for the supervisors' WhatsApp group.
 *
 * There is no server here and no WhatsApp account: the browser draws the card, and either hands
 * the image to the phone's own share sheet or opens WhatsApp with the text already written. The
 * supervisor still presses send, in the group he already uses.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { useI18n } from '../i18n/index.tsx';
import { buttonClass, ghostButtonClass } from './Shell.tsx';
import { shiftShareText, type ShareLine } from '../utils/shift-share.ts';

const WIDTH = 1080;
const HEIGHT = 1350;
const MARGIN = 72;

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(' ');
  const rows: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && current) {
      rows.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) rows.push(current);
  return rows;
}

/** The card itself, drawn on a canvas so it can leave the browser as an image. */
export function drawCard(canvas: HTMLCanvasElement, headline: string, rendered: string[], rtl: boolean) {
  const ratio = 2;
  canvas.width = WIDTH * ratio;
  canvas.height = HEIGHT * ratio;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(ratio, ratio);
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = rtl ? 'right' : 'left';
  const x = rtl ? WIDTH - MARGIN : MARGIN;
  const family = '"Noto Naskh Arabic", "Segoe UI", system-ui, sans-serif';

  ctx.fillStyle = '#0b1220';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(0, 0, WIDTH, 14);

  let y = 130;
  ctx.fillStyle = '#f8fafc';
  ctx.font = `bold 52px ${family}`;
  for (const row of wrap(ctx, headline, WIDTH - MARGIN * 2)) {
    ctx.fillText(row, x, y);
    y += 66;
  }

  y += 24;
  ctx.font = `34px ${family}`;
  for (const line of rendered) {
    const rows = wrap(ctx, line, WIDTH - MARGIN * 2 - 40);
    ctx.fillStyle = '#93c5fd';
    ctx.fillText('•', x, y);
    ctx.fillStyle = '#e2e8f0';
    rows.forEach((row, index) => {
      ctx.fillText(row, x - 40, y + index * 48);
    });
    y += rows.length * 48 + 30;
  }

  ctx.fillStyle = '#64748b';
  ctx.font = `28px ${family}`;
  ctx.fillText('LEANZR FlowLab', x, HEIGHT - 56);
}

async function cardFile(headline: string, rendered: string[], rtl: boolean): Promise<File | null> {
  const canvas = document.createElement('canvas');
  drawCard(canvas, headline, rendered, rtl);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((value) => resolve(value), 'image/png'));
  if (!blob) return null;
  return new File([blob], 'shift-plan.png', { type: 'image/png' });
}

export function SharePlanCard({ headline, lines, fileBase }: { headline: string; lines: ShareLine[]; fileBase: string }) {
  const { t, dir, locale } = useI18n();
  const [note, setNote] = useState<string | null>(null);
  const rendered = useMemo(() => lines.map((line) => t(line.key, line.params)), [lines, t]);
  const text = useMemo(() => shiftShareText(headline, lines, t), [headline, lines, t]);
  const rtl = dir === 'rtl';

  const share = useCallback(async () => {
    setNote(null);
    try {
      const file = await cardFile(headline, rendered, rtl);
      const canShareFile = Boolean(file) && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file as File] });
      if (file && canShareFile) {
        await navigator.share({ files: [file], text });
        setNote(t('The card went to the share sheet. Pick the group and send it.'));
        return;
      }
      if (file) {
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${fileBase}-${new Date().toISOString().slice(0, 10)}.png`;
        link.click();
        URL.revokeObjectURL(url);
      }
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
      setNote(file
        ? t('The image was downloaded and WhatsApp opened with the text. Attach the image to the group.')
        : t('WhatsApp opened with the text. The image could not be drawn on this browser.'));
    } catch (problem) {
      setNote(t('The share sheet did not open. The text is below; copy it into the group.'));
    }
  }, [fileBase, headline, rendered, rtl, t, text]);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setNote(t('The text was copied. Paste it into the group.'));
    } catch {
      setNote(t('This browser did not allow copying. Select the text below and copy it.'));
    }
  }, [t, text]);

  return (
    <div className="space-y-2">
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4" dir={dir}>
        <div className="text-sm font-semibold text-slate-100">{headline}</div>
        <ul className="mt-2 space-y-1 text-sm text-slate-300">
          {rendered.map((line, index) => <li key={index}>• {line}</li>)}
        </ul>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass} onClick={() => void share()}>{t('Send to the group')}</button>
        <button type="button" className={ghostButtonClass} onClick={() => void copy()}>{t('Copy the text')}</button>
      </div>
      {note && <p className="text-xs text-slate-400" dir={locale === 'ar' ? 'rtl' : 'ltr'}>{note}</p>}
    </div>
  );
}
