/**
 * The recorded line as blocks: which stages form one unit of work, who is on it, and the order the
 * recording imposes. Everything on this screen is derived from the 71 recorded stages by
 * `line-blocks.ts`; nothing here is typed in by hand.
 */
import { useMemo } from 'react';
import { useProject } from '../hooks/useProject.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, LanguageToggle, Spinner, ghostButtonClass } from '../components/Shell.tsx';
import { navigate } from '../router.ts';
import { buildLinePlan, MAX_STAGES_PER_BLOCK } from '../utils/line-blocks.ts';
import lineData from '../data/line-stages.json';

const PHASE_LABEL: Record<string, string> = {
  assembly: 'تجميع',
  quality: 'فحص جودة',
  packing: 'تغليف',
};

export function BlocksPage({ projectId, onSignOut }: { projectId: string; onSignOut: () => void }) {
  const { t, formatNumber } = useI18n();
  const { state, load } = useProject(projectId);
  const project = state.project;

  const plan = useMemo(() => buildLinePlan(lineData.stages), []);
  const stages = lineData.stages;
  const actionCount = useMemo(() => stages.reduce((sum, stage) => sum + stage.elements.length, 0), [stages]);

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
  const ruleTotal = plan.precedence.length + plan.forbidden.length;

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
        <section className="rounded-lg border border-slate-800 bg-slate-900/40 p-3">
          <div className="text-xs text-slate-400">
            {lineData.meta.plant} · خط {lineData.meta.line} · {lineData.meta.model} · تاكت {formatNumber(lineData.meta.taktSeconds, 2)} ث · {n(stages.length)} مرحلة · {n(actionCount)} حركة
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ['البلوكات', plan.blocks.length],
              ['قواعد الترتيب', ruleTotal],
              ['العمال', plan.workers.length],
              ['المراحل', stages.length],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded border border-slate-800 bg-slate-950 p-2 text-center">
                <div className="text-[11px] text-slate-400">{String(label)}</div>
                <div className="text-xl font-bold text-cyan-300">{n(Number(value))}</div>
              </div>
            ))}
          </div>
          <div className="mt-2 text-[11px] text-slate-500">
            البلوك = مراحل متتالية بنفس الموضوع، وبحد أقصى {n(MAX_STAGES_PER_BLOCK)} مراحل في البلوك. القواعد مستخرجة من ترتيب التسجيل نفسه.
          </div>
        </section>

        <section className="rounded-lg border border-slate-800 bg-slate-900/40 p-3">
          <div className="mb-2 text-emerald-300">البلوكات والعمال</div>
          <div className="max-h-[26rem] overflow-auto">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-slate-900 text-slate-400">
                <tr>
                  <th className="p-1 text-start font-normal">#</th>
                  <th className="p-1 text-start font-normal">الموضوع</th>
                  <th className="p-1 text-start font-normal">المرحلة</th>
                  <th className="p-1 text-start font-normal">المراحل</th>
                  <th className="p-1 text-start font-normal">الحركات</th>
                  <th className="p-1 text-start font-normal">النوع</th>
                  <th className="p-1 text-start font-normal">العامل</th>
                </tr>
              </thead>
              <tbody>
                {plan.blocks.map((block) => (
                  <tr key={block.id} className="border-t border-slate-800">
                    <td className="p-1 font-mono text-slate-400">{n(block.index)}</td>
                    <td className="p-1 text-slate-100">{block.subject}</td>
                    <td className="p-1 font-mono text-slate-300">
                      {block.stageFrom === block.stageTo ? n(block.stageFrom) : `${n(block.stageFrom)} إلى ${n(block.stageTo)}`}
                    </td>
                    <td className="p-1 font-mono text-slate-300">{n(block.stageCount)}</td>
                    <td className="p-1 font-mono text-slate-300">{n(block.elementCount)}</td>
                    <td className="p-1 text-slate-400">{PHASE_LABEL[block.phase]}</td>
                    <td className="p-1 text-cyan-200">{block.worker}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-emerald-800/60 bg-slate-900/40 p-3">
            <div className="mb-1 text-emerald-300">الترتيب المسلّم بيه ({n(plan.precedence.length)})</div>
            <ul className="max-h-64 space-y-1 overflow-auto text-[11px] text-slate-300">
              {plan.precedence.map((rule) => (
                <li key={`p-${rule.block}-${rule.other}`} className="rounded border border-slate-800 px-2 py-1">
                  بلوك {n(rule.block)} ({rule.blockSubject}) قبل بلوك {n(rule.other)} ({rule.otherSubject})
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-lg border border-rose-800/60 bg-slate-900/40 p-3">
            <div className="mb-1 text-rose-300">الترتيب الممنوع ({n(plan.forbidden.length)})</div>
            <ul className="max-h-64 space-y-1 overflow-auto text-[11px] text-slate-300">
              {plan.forbidden.map((rule) => (
                <li key={`f-${rule.block}-${rule.other}`} className="rounded border border-slate-800 px-2 py-1">
                  بلوك {n(rule.block)} ({rule.blockSubject}) ما يجيش قبل بلوك {n(rule.other)} ({rule.otherSubject})
                  {rule.reason === 'repeat' ? ' — نفس الموضوع بيتكرر' : ''}
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>
    </div>
  );
}
