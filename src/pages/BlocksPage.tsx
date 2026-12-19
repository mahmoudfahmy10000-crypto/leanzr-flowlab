/**
 * The line as blocks: each station is one unit of work, with the people standing on it and the
 * steps it carries. Everything here is read from the project the server returned — stations, tasks,
 * workers and who stands where — so the screen agrees with the line board instead of a file that
 * used to ship with the build. Ordering rules come from the task precedence graph.
 */
import { useMemo } from 'react';
import { useProject } from '../hooks/useProject.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, LanguageToggle, Spinner, ghostButtonClass } from '../components/Shell.tsx';
import { navigate } from '../router.ts';
import { buildStationPlan } from '../utils/line-blocks.ts';

export function BlocksPage({ projectId, onSignOut }: { projectId: string; onSignOut: () => void }) {
  const { t, formatNumber } = useI18n();
  const { state, load } = useProject(projectId);
  const project = state.project;

  const plan = useMemo(() => (project
    ? buildStationPlan({
      stations: project.stations ?? [],
      tasks: project.tasks ?? [],
      workers: project.workers ?? [],
      stationWorkers: project.stationWorkers ?? {},
    })
    : null), [project]);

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

  const n = (value: number) => formatNumber(value, 0);
  const hasLine = Boolean(plan && plan.blocks.length && plan.totalTasks);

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
        {!hasLine ? (
          <section className="rounded-lg border border-amber-800/60 bg-slate-900/40 p-4">
            <div className="mb-1 text-amber-300">مفيش بيانات خط</div>
            <div className="text-xs text-slate-400">
              الصفحة دي بتقرأ محطات المشروع ومهامه من السيرفر. المشروع ده مفيهوش محطات أو مفيهوش مهام،
              فمفيش بلوكات تتعرض. ضيف المحطات والمهام من شاشة الخط الأول.
            </div>
          </section>
        ) : (
          <>
            <section className="rounded-lg border border-slate-800 bg-slate-900/40 p-3">
              <div className="text-xs text-slate-400">
                {project.partNumber ? `${project.partNumber} · ` : ''}{n(plan!.blocks.length)} محطة · {n(plan!.totalTasks)} حركة · {n(Math.round(plan!.totalSeconds))} ثانية شغل · {n(plan!.workers.length)} عامل
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  ['البلوكات', plan!.blocks.length],
                  ['قواعد الترتيب', plan!.precedence.length + plan!.forbidden.length],
                  ['العمال', plan!.workers.length],
                  ['المحطات', plan!.blocks.length],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded border border-slate-800 bg-slate-950 p-2 text-center">
                    <div className="text-[11px] text-slate-400">{String(label)}</div>
                    <div className="text-xl font-bold text-cyan-300">{n(Number(value))}</div>
                  </div>
                ))}
              </div>
              <div className="mt-2 text-[11px] text-slate-500">
                البلوك = محطة واحدة بخطواتها والناس الواقفة عليها. قواعد الترتيب مستخرجة من تسلسل المهام نفسه: كل خطوة لازم تسبق اللي بعدها.
              </div>
            </section>

            <section className="rounded-lg border border-slate-800 bg-slate-900/40 p-3">
              <div className="mb-2 text-emerald-300">المحطات والعمال</div>
              <div className="max-h-[26rem] overflow-auto">
                <table className="w-full text-[12px]">
                  <thead className="sticky top-0 bg-slate-900 text-slate-400">
                    <tr>
                      <th className="p-1 text-start font-normal">#</th>
                      <th className="p-1 text-start font-normal">المحطة</th>
                      <th className="p-1 text-start font-normal">الاسم</th>
                      <th className="p-1 text-start font-normal">الحركات</th>
                      <th className="p-1 text-start font-normal">الزمن</th>
                      <th className="p-1 text-start font-normal">العمال</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan!.blocks.map((block) => (
                      <tr key={block.id} className="border-t border-slate-800">
                        <td className="p-1 font-mono text-slate-400">{n(block.index)}</td>
                        <td className="p-1 font-mono text-slate-200">{block.code}</td>
                        <td className="p-1 text-slate-100">{block.name}</td>
                        <td className="p-1 font-mono text-slate-300">{n(block.taskCount)}</td>
                        <td className="p-1 font-mono text-slate-300">{n(Math.round(block.seconds))}s</td>
                        <td className="p-1 text-cyan-200">
                          {block.workers.length ? block.workers.join('، ') : <span className="text-rose-300">{t('Nobody')}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-emerald-800/60 bg-slate-900/40 p-3">
                <div className="mb-1 text-emerald-300">الترتيب المسلّم بيه ({n(plan!.precedence.length)})</div>
                <ul className="max-h-64 space-y-1 overflow-auto text-[11px] text-slate-300">
                  {plan!.precedence.map((rule) => (
                    <li key={`p-${rule.block}-${rule.other}`} className="rounded border border-slate-800 px-2 py-1">
                      {rule.blockCode} قبل {rule.otherCode}
                    </li>
                  ))}
                  {plan!.precedence.length === 0 && <li className="text-slate-500">مفيش ترتيب بين محطات مختلفة في المشروع ده.</li>}
                </ul>
              </div>
              <div className="rounded-lg border border-rose-800/60 bg-slate-900/40 p-3">
                <div className="mb-1 text-rose-300">الترتيب الممنوع ({n(plan!.forbidden.length)})</div>
                <ul className="max-h-64 space-y-1 overflow-auto text-[11px] text-slate-300">
                  {plan!.forbidden.map((rule) => (
                    <li key={`f-${rule.block}-${rule.other}`} className="rounded border border-slate-800 px-2 py-1">
                      {rule.blockCode} ما تجيش قبل {rule.otherCode}
                    </li>
                  ))}
                  {plan!.forbidden.length === 0 && <li className="text-slate-500">مفيش ترتيب ممنوع بين محطات مختلفة في المشروع ده.</li>}
                </ul>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
