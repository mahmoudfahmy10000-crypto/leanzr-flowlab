/**
 * The recorded line as blocks: which stages form one unit of work, who is on it, and the order the
 * recording imposes. The recorded stage file is not shipped with this build, so the screen renders an
 * explicit "no data" state instead of inventing numbers. `line-blocks.ts` still derives blocks,
 * ordering rules and workers from any stage list it is given.
 */
import { useProject } from '../hooks/useProject.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, LanguageToggle, Spinner, ghostButtonClass } from '../components/Shell.tsx';
import { navigate } from '../router.ts';

export function BlocksPage({ projectId, onSignOut }: { projectId: string; onSignOut: () => void }) {
  const { t } = useI18n();
  const { state, load } = useProject(projectId);
  const project = state.project;

  if (state.status === 'loading') {
    return <div className="flex min-h-screen items-center justify-center bg-slate-950"><Spinner label={t('Loading')} /></div>;
  }
  if (!project) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-6">
        <Banner tone="danger">{t('The server could not be reached. Your work stays on this screen; do not close the tab.')}</Banner>
        <button type="button" className={ghostButtonClass} onClick={() => void load()}>{t('Retry')}</button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/50">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <div className="text-lg font-bold">بلوكات الخط والترتيب</div>
            <div className="text-xs text-slate-400">{project.name}</div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <LanguageToggle />
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}`)}>{t('Morning plan')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/board`)}>{t('Line board')}</button>
            <button type="button" className={ghostButtonClass} onClick={onSignOut}>{t('Sign out')}</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 px-4 py-4 text-sm">
        <section className="rounded-lg border border-amber-800/60 bg-slate-900/40 p-4">
          <div className="mb-1 text-amber-300">مفيش بيانات مراحل</div>
          <div className="text-xs text-slate-400">
            البلوكات وقواعد الترتيب والعمال بيتحسبوا من ملف مراحل الخط، والملف مش موجود في النسخة دي.
            الصفحة هتفضل فاضية زي ما هي لحد ما بيانات المراحل تتحمّل تاني، من غير أي أرقام مقدّرة.
          </div>
        </section>
      </main>
    </div>
  );
}
