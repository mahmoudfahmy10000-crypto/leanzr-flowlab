/** Keep the device's data portable: download a backup file, restore one. */
import React, { useRef, useState } from 'react';
import { backup } from '../api.ts';
import { useI18n } from '../i18n/index.tsx';
import { buttonClass, ghostButtonClass } from './Shell.tsx';

export function BackupPanel({ onRestored }: { onRestored: () => void }) {
  const { t } = useI18n();
  const fileInput = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const store = backup;
  if (!store) return null;

  const download = () => {
    setFailed(null);
    const text = store.exportAll();
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `leanzr-backup-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    setNote(t('Backup downloaded. Keep the file somewhere safe.'));
  };

  const restore = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setFailed(null);
    try {
      const text = await file.text();
      const result = store.importAll(text);
      setNote(t('Restored {count} line(s) from the file.', { count: result.projects }));
      onRestored();
    } catch {
      setFailed(t('That file is not a LEANZR backup. Nothing was changed.'));
    }
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
      <h2 className="text-sm font-semibold">{t('Backup and restore')}</h2>
      <p className="mt-1 text-xs text-slate-400">{t('Your lines live in this browser only. Download a backup to keep them safe or to move them to another device.')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={buttonClass} onClick={download}>{t('Download backup')}</button>
        <button type="button" className={ghostButtonClass} onClick={() => fileInput.current?.click()}>{t('Restore from a file')}</button>
        <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" onChange={restore} />
      </div>
      {note && <p className="mt-2 text-xs text-emerald-300">{note}</p>}
      {failed && <p className="mt-2 text-xs text-rose-300">{failed}</p>}
    </section>
  );
}
