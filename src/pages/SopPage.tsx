/**
 * The printed work instruction: one sheet per stage, built from the time study, with the photo
 * taken at that step. This is the sheet that hangs on the station, so it prints on white and
 * carries the times the study measured rather than a rounded copy.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { api, ApiRequestError, type StudyPayload } from '../api.ts';
import { useProject } from '../hooks/useProject.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, LanguageToggle, Spinner, buttonClass, ghostButtonClass } from '../components/Shell.tsx';
import { evaluateProject } from '../utils/evaluate.ts';
import { buildSop, type SopClass } from '../utils/sop.ts';
import { elementStandardTime } from '../../shared/study-math.mjs';
import { navigate, useRoute } from '../router.ts';
import { ShopFloorKiosk } from '../components/ShopFloorKiosk.tsx';
import { qrToSvgDataUrl } from '../utils/qr-svg.ts';
import { apiErrorMessage } from '../api-errors.ts';

/**
 * The time printed on the sheet is the standard time per unit: the measured mean, the rating and
 * the allowance applied, and the frequency included. The study screen shows the same number.
 */
const standardTimeOf = (element: unknown): number | null => {
  const row = elementStandardTime(element as never) as { perCycleStandardTime: number | null };
  return row.perCycleStandardTime;
};

const classLabel: Record<SopClass, string> = {
  VA: 'Adds value',
  NVAR: 'Necessary, no value',
  NVA: 'Waste',
  walk: 'Walking',
  wait: 'Waiting',
};

export function SopPage({ projectId, studyId, onBack }: { projectId: string; studyId?: string; onBack: () => void }) {
  const { t, formatNumber } = useI18n();
  const route = useRoute();
  const [kioskMode, setKioskMode] = useState(() => route.query.get('kiosk') === '1');
  const [kioskStation, setKioskStation] = useState<string | null>(() => route.query.get('station'));
  const { state, load } = useProject(projectId);
  const [study, setStudy] = useState<StudyPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!studyId) return;
    api.study(studyId)
      .then((result) => setStudy(result.study as unknown as StudyPayload))
      .catch((problem) => setError(apiErrorMessage(problem, t)));
  }, [studyId]);

  const project = state.project;
  const doc = useMemo(() => {
    if (!project || !study) return null;
    const standardTimes: Record<string, number | null> = {};
    for (const element of study.elements) standardTimes[element.id] = standardTimeOf(element);
    const takt = evaluateProject(project).metrics.taktTimeSeconds;
    return buildSop({
      project,
      studyName: study.name,
      elements: study.elements,
      standardTimes,
      taktSeconds: takt > 0 ? takt : null,
    });
  }, [project, study]);

  if (state.status === 'loading' || (!study && !error)) {
    return <div className="flex min-h-screen items-center justify-center bg-slate-950"><Spinner label={t('Loading')} /></div>;
  }
  if (!project || !doc) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-6">
        <Banner tone="danger">{t('This work instruction could not be built. Open the study and check that it has elements with times.')}</Banner>
        <button type="button" className={buttonClass} onClick={() => { void load(); onBack(); }}>{t('Back to the study')}</button>
      </div>
    );
  }

  if (kioskMode) {
    return (
      <ShopFloorKiosk
        projectName={doc.projectName}
        studyTitle={doc.title}
        taktSeconds={doc.taktSeconds}
        stations={doc.stations}
        initialStationCode={kioskStation}
        onExit={() => setKioskMode(false)}
      />
    );
  }

  const stationQrUrl = (stationCode: string) => {
    const base = typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '';
    return qrToSvgDataUrl(`${base}#/p/${projectId}/sop/${studyId ?? ''}?kiosk=1&station=${encodeURIComponent(stationCode)}`);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/50 print:hidden">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <div className="text-lg font-bold">{t('Work instruction')}</div>
            <div className="text-xs text-slate-400">{doc.projectName} · {doc.title}</div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <button type="button" className={buttonClass} onClick={() => { setKioskStation(doc.stations[0]?.code ?? null); setKioskMode(true); }}>شاشة الصالة (Kiosk)</button>
            <button type="button" className={buttonClass} onClick={() => window.print()}>{t('Print')}</button>
            <button type="button" className={ghostButtonClass} onClick={onBack}>{t('Back to the study')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}`)}>{t('Morning plan')}</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 px-4 py-4">
        {doc.stepsWithoutPhoto > 0 && (
          <Banner tone="warn">
            {t('{missing} of {total} steps still have no photo. The sheet prints without them, and the stage is marked as not illustrated.', {
              missing: doc.stepsWithoutPhoto, total: doc.totalSteps,
            })}
          </Banner>
        )}
        {doc.unassigned.length > 0 && (
          <Banner tone="warn">
            {t('{count} elements are on no stage: they name no task, or a task that stands on no station. They are listed at the end instead of being placed on the wrong sheet.', { count: doc.unassigned.length })}
          </Banner>
        )}

        <article className="space-y-4 bg-white p-6 text-slate-900 print:p-0">
          <header className="flex items-start justify-between border-b-2 border-slate-900 pb-3">
            <div>
              <div className="text-xl font-bold">{doc.projectName}</div>
              <div className="text-sm">{doc.title}{doc.partNumber ? ` · ${doc.partNumber}` : ''}</div>
            </div>
            <div className="text-end text-xs">
              <div>{new Date().toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' })}</div>
              <div>{t('Takt')}: {doc.taktSeconds === null ? '—' : `${formatNumber(doc.taktSeconds, 1)}s`}</div>
              <div>{t('Photos')}: {doc.photoCount} / {doc.totalSteps}</div>
            </div>
          </header>

          {doc.stations.map((station) => (
            <section key={station.code} className="break-inside-avoid">
              <div className="flex items-center justify-between gap-3 border-b border-slate-400 pb-1">
                <div>
                  <h2 className="text-base font-bold">{station.code} · {station.name}</h2>
                  <span className="text-xs tabular-nums">
                    {t('Stage time')}: {station.totalTime === null ? '—' : `${formatNumber(station.totalTime, 1)}s`}
                    {' · '}
                    {t('Value-adding steps')}: {station.vaSteps}/{station.steps.length}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="rounded border border-slate-400 px-2 py-1 text-[10px] font-semibold text-slate-800 print:hidden"
                    onClick={() => { setKioskStation(station.code); setKioskMode(true); }}
                  >
                    عرض تابلت
                  </button>
                  {(() => {
                    const qr = stationQrUrl(station.code);
                    return qr ? <img src={qr} alt={`QR ${station.code}`} className="h-12 w-12 border border-slate-300" /> : null;
                  })()}
                </div>
              </div>
              {station.steps.length === 0 ? (
                <p className="py-2 text-xs text-slate-600">{t('No step of this study is recorded on this stage.')}</p>
              ) : (
                <table className="mt-1 w-full text-xs">
                  <thead>
                    <tr className="text-slate-600">
                      <th className="w-8 py-1 text-start">#</th>
                      <th className="w-20 py-1 text-start">{t('Photo')}</th>
                      <th className="py-1 text-start">{t('Step')}</th>
                      <th className="w-24 py-1 text-start">{t('Task')}</th>
                      <th className="w-32 py-1 text-start">{t('Type')}</th>
                      <th className="w-20 py-1 text-end">{t('Time')}</th>
                      <th className="w-20 py-1 text-end">{t('Cumulative')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {station.steps.map((step, index) => (
                      <tr key={step.elementId} className="border-t border-slate-200 align-top">
                        <td className="py-1 tabular-nums">{index + 1}</td>
                        <td className="py-1">
                          {step.photo
                            ? <img src={step.photo} alt={step.name} className="h-14 w-14 rounded border border-slate-300 object-cover" />
                            : <span className="text-slate-400">{t('no photo')}</span>}
                        </td>
                        <td className="py-1">{step.name}{step.notes ? <span className="block text-slate-500">{step.notes}</span> : null}</td>
                        <td className="py-1 tabular-nums">{step.taskCode ?? '—'}</td>
                        <td className="py-1">{step.classification ? t(classLabel[step.classification]) : '—'}</td>
                        <td className="py-1 text-end tabular-nums">{step.standardTime === null ? '—' : `${formatNumber(step.standardTime, 1)}s`}</td>
                        <td className="py-1 text-end tabular-nums">{step.cumulativeTime === null ? '—' : `${formatNumber(step.cumulativeTime, 1)}s`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          ))}

          {doc.unassigned.length > 0 && (
            <section className="break-inside-avoid border-t-2 border-slate-900 pt-2">
              <h2 className="text-sm font-bold">{t('Not on any stage')}</h2>
              <ul className="mt-1 space-y-1 text-xs">
                {doc.unassigned.map((step) => (
                  <li key={step.elementId}>
                    {step.name}
                    {step.taskCode ? ` · ${step.taskCode}` : ''}
                    {' · '}
                    {step.standardTime === null ? t('no time') : `${formatNumber(step.standardTime, 1)}s`}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <footer className="border-t border-slate-400 pt-2 text-[10px] text-slate-600">
            {t('Built from the time study {name}. Times are the study standard times, not rounded.', { name: doc.title })}
          </footer>
        </article>
      </main>
    </div>
  );
}
