/**
 * Structured Line Layout & Work Block Builder.
 * Lets the IE engineer configure Single / Two-Sided / U-Cell layouts, station sides (L/R),
 * mounted utilities/fixtures, partial-locked pinned blocks, atomic movable blocks,
 * before/after windows, and run the constraint-aware block optimizer with live feedback.
 */
import React, { useMemo, useState } from 'react';
import type { FlowProject, LayoutType, LineSide, WorkBlock, Workstation } from '../types/flowlab.ts';
import { runBlockLayoutOptimization, stationPosition, stationSide, validateBeforeSolve } from '../utils/block-constraints.ts';
import { Banner, buttonClass, Field, ghostButtonClass, inputClass } from './Shell.tsx';
import { useI18n } from '../i18n/index.tsx';

export function LayoutPanel({
  project,
  taktSeconds,
  readOnly,
  onChange,
}: {
  project: FlowProject;
  taktSeconds: number;
  readOnly: boolean;
  onChange: (next: FlowProject, note?: string) => void;
}) {
  const { t, formatNumber } = useI18n();
  const layoutType: LayoutType = project.layout?.type ?? 'single';
  const [blockName, setBlockName] = useState('');
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [blockMode, setBlockMode] = useState<WorkBlock['mode']>('atomic');
  const [blockSide, setBlockSide] = useState<LineSide>('E');
  const [fixedStationId, setFixedStationId] = useState<string>(project.stations[0]?.id ?? '');
  const [beforeBlockId, setBeforeBlockId] = useState<string>('');
  const [afterBlockId, setAfterBlockId] = useState<string>('');
  const [reqCapsText, setReqCapsText] = useState('');
  const [maxMoves, setMaxMoves] = useState<string>('');
  const [previewOpen, setPreviewOpen] = useState(false);

  const preSolve = useMemo(() => validateBeforeSolve(project, taktSeconds), [project, taktSeconds]);
  const optimization = useMemo(
    () => (previewOpen ? runBlockLayoutOptimization(project, taktSeconds, {
      maxMoves: maxMoves.trim() ? Math.max(0, Number(maxMoves)) : undefined,
    }) : null),
    [previewOpen, project, taktSeconds, maxMoves],
  );

  const positions = useMemo(() => {
    const map = new Map<number, Workstation[]>();
    project.stations.forEach((st, idx) => {
      const pos = stationPosition(st, idx);
      const list = map.get(pos) ?? [];
      list.push(st);
      map.set(pos, list);
    });
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [project.stations]);

  const setLayoutType = (type: LayoutType) => {
    onChange({ ...project, layout: { ...(project.layout ?? { type }), type } }, `Layout: ${type}`);
  };

  const patchStation = (stationId: string, patch: Partial<Workstation>) => {
    onChange({
      ...project,
      stations: project.stations.map((s) => (s.id === stationId ? { ...s, ...patch } : s)),
    });
  };

  const addBlock = (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedTaskIds.length) return;
    const id = `blk_${crypto.randomUUID().slice(0, 8)}`;
    const caps = reqCapsText.split(',').map((c) => c.trim()).filter(Boolean);
    const nextBlock: WorkBlock = {
      id,
      name: blockName.trim() || selectedTaskIds.map((tid) => project.tasks.find((x) => x.id === tid)?.code ?? tid).join(' + '),
      parentTaskIds: [...selectedTaskIds],
      mode: blockMode,
      side: blockSide,
      fixedStationId: blockMode === 'pinned' ? (fixedStationId || null) : null,
      requiredCapabilities: caps,
      window: (beforeBlockId || afterBlockId)
        ? {
            beforeBlockIds: beforeBlockId ? [beforeBlockId] : undefined,
            afterBlockIds: afterBlockId ? [afterBlockId] : undefined,
          }
        : undefined,
    };
    onChange({ ...project, workBlocks: [...(project.workBlocks ?? []), nextBlock] }, `Added block ${nextBlock.name}`);
    setBlockName('');
    setSelectedTaskIds([]);
    setReqCapsText('');
    setBeforeBlockId('');
    setAfterBlockId('');
  };

  const removeBlock = (blockId: string) => {
    onChange({
      ...project,
      workBlocks: (project.workBlocks ?? []).filter((b) => b.id !== blockId),
      blockEdges: (project.blockEdges ?? []).filter((e) => e.fromBlockId !== blockId && e.toBlockId !== blockId),
    });
  };

  const blocks = project.workBlocks ?? [];

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">خريطة الخط والقيود الفيزيائية (Layout & Constraints)</h2>
            <p className="text-xs text-slate-400">
              حدّد شكل الخط، جانب كل محطة (يمين/شمال)، المرافق والتولز المثبتة، وبلوكات العمل الثابتة أو المتحركة بنطاق قبل/بعد.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            {([
              ['single', 'خط فردي (Single)'],
              ['two-sided', 'خط بجانبين (L / R)'],
              ['u-cell', 'خلية U-Cell'],
              ['l-cell', 'خط L-Cell'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                disabled={readOnly}
                onClick={() => setLayoutType(value)}
                className={`rounded-lg border px-3 py-1.5 ${
                  layoutType === value ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200' : 'border-slate-700 text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {!preSolve.ok && (
          <div className="space-y-2">
            {preSolve.issues.map((issue, idx) => (
              <Banner key={`${issue.code}-${idx}`} tone="danger">{issue.message}</Banner>
            ))}
          </div>
        )}

        <div className="space-y-3">
          {positions.map(([pos, list]) => {
            const left = list.filter((s) => stationSide(s) === 'L');
            const right = list.filter((s) => stationSide(s) === 'R');
            const center = list.filter((s) => stationSide(s) === 'center');
            const renderCard = (st: Workstation) => {
              const pinnedHere = preSolve.blocks.filter((b) => b.mode === 'pinned' && b.fixedStationId === st.id);
              const rem = preSolve.remainingCapacity[st.id];
              return (
                <div key={st.id} className="rounded-lg border border-slate-700 bg-slate-950/70 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-cyan-300">{st.code} · {st.name}</span>
                    <span className="text-slate-400">متبقي: {Number.isFinite(rem) ? `${formatNumber(rem, 0)}s` : '—'}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400">الموضع</span>
                      <input
                        type="number"
                        min={1}
                        disabled={readOnly}
                        className={inputClass}
                        value={st.position ?? pos}
                        onChange={(e) => patchStation(st.id, { position: Math.max(1, Number(e.target.value) || 1) })}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400">الجانب</span>
                      <select
                        disabled={readOnly}
                        className={inputClass}
                        value={st.side ?? 'center'}
                        onChange={(e) => patchStation(st.id, { side: e.target.value as 'L' | 'R' | 'center' })}
                      >
                        <option value="center">منتصف</option>
                        <option value="L">شمال (L)</option>
                        <option value="R">يمين (R)</option>
                      </select>
                    </label>
                    <label className="flex items-end gap-1.5 pb-2">
                      <input
                        type="checkbox"
                        disabled={readOnly}
                        checked={Boolean(st.locked)}
                        onChange={(e) => patchStation(st.id, { locked: e.target.checked })}
                      />
                      <span>قفل كامل 🔒</span>
                    </label>
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-slate-400">المرافق والتولز (مفصولة بفاصلة: air, 3-phase, drum_hoist)</span>
                    <input
                      disabled={readOnly}
                      className={inputClass}
                      value={(st.capabilities ?? []).join(', ')}
                      onChange={(e) => patchStation(st.id, { capabilities: e.target.value.split(',').map((c) => c.trim()).filter(Boolean) })}
                    />
                  </label>
                  {pinnedHere.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {pinnedHere.map((b) => (
                        <span key={b.id} className="rounded bg-amber-500/20 px-2 py-0.5 text-[11px] text-amber-200">
                          🔒 {b.label} ({b.totalSec}s)
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            };

            return (
              <div key={pos} className="rounded-xl border border-slate-800 bg-slate-900/30 p-3">
                <div className="mb-2 text-xs font-semibold text-slate-400">الموضع #{pos}</div>
                {layoutType === 'two-sided' ? (
                  <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr] items-stretch">
                    <div className="space-y-2">{left.length ? left.map(renderCard) : <div className="rounded-lg border border-dashed border-slate-800 p-3 text-xs text-slate-500">لا محطة على الشمال (L)</div>}</div>
                    <div className="flex items-center justify-center rounded-lg bg-cyan-950/40 px-3 py-2 text-xs font-bold text-cyan-300">⬇ السير #{pos}</div>
                    <div className="space-y-2">{right.length ? right.map(renderCard) : <div className="rounded-lg border border-dashed border-slate-800 p-3 text-xs text-slate-500">لا محطة على اليمين (R)</div>}</div>
                    {center.length > 0 && <div className="md:col-span-3 space-y-2">{center.map(renderCard)}</div>}
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.map(renderCard)}</div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-4">
        <h2 className="text-base font-semibold">بلوكات العمل (Work Blocks — قفل جزئي / كتلة / قبل-بعد)</h2>
        {!readOnly && (
          <form onSubmit={addBlock} className="grid gap-3 rounded-lg border border-slate-800 bg-slate-950/50 p-3 sm:grid-cols-3 text-xs">
            <Field label="اسم البلوك">
              <input className={inputClass} value={blockName} onChange={(e) => setBlockName(e.target.value)} placeholder="مثال: بلوك هولدر البراكت" />
            </Field>
            <Field label="نوع الحركة">
              <select className={inputClass} value={blockMode} onChange={(e) => setBlockMode(e.target.value as WorkBlock['mode'])}>
                <option value="atomic">كتلة متحركة معاً (Atomic)</option>
                <option value="pinned">ثابت في محطته (Pinned 🔒)</option>
                <option value="windowed">متحرك بنطاق قبل/بعد (Windowed)</option>
                <option value="soft_splittable">قابل للتقسيم بتكلفة (Soft)</option>
              </select>
            </Field>
            <Field label="جانب الخط">
              <select className={inputClass} value={blockSide} onChange={(e) => setBlockSide(e.target.value as LineSide)}>
                <option value="E">أي جانب (E)</option>
                <option value="L">شمال فقط (L)</option>
                <option value="R">يمين فقط (R)</option>
                <option value="B">الجانبين معاً (Both)</option>
              </select>
            </Field>
            {blockMode === 'pinned' && (
              <Field label="المحطة المثبتة">
                <select className={inputClass} value={fixedStationId} onChange={(e) => setFixedStationId(e.target.value)}>
                  {project.stations.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
                </select>
              </Field>
            )}
            <Field label="المرافق المطلوبة (فاصلة)">
              <input className={inputClass} value={reqCapsText} onChange={(e) => setReqCapsText(e.target.value)} placeholder="air, drum_hoist" />
            </Field>
            <Field label="يجب أن يكون قبل البلوك">
              <select className={inputClass} value={beforeBlockId} onChange={(e) => setBeforeBlockId(e.target.value)}>
                <option value="">—</option>
                {blocks.map((b) => <option key={b.id} value={b.id}>{b.name || b.id}</option>)}
              </select>
            </Field>
            <Field label="يجب أن يكون بعد البلوك">
              <select className={inputClass} value={afterBlockId} onChange={(e) => setAfterBlockId(e.target.value)}>
                <option value="">—</option>
                {blocks.map((b) => <option key={b.id} value={b.id}>{b.name || b.id}</option>)}
              </select>
            </Field>
            <div className="sm:col-span-3 space-y-1">
              <span className="text-slate-400">اختر العمليات الداخلة في البلوك:</span>
              <div className="flex flex-wrap gap-1.5">
                {project.tasks.map((task) => {
                  const active = selectedTaskIds.includes(task.id);
                  return (
                    <button
                      key={task.id}
                      type="button"
                      onClick={() => setSelectedTaskIds((prev) => active ? prev.filter((id) => id !== task.id) : [...prev, task.id])}
                      className={`rounded-full border px-2.5 py-1 ${active ? 'border-cyan-500 bg-cyan-500/20 text-cyan-200' : 'border-slate-700 text-slate-300'}`}
                    >
                      {task.code} ({task.duration}s)
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="sm:col-span-3">
              <button type="submit" className={buttonClass} disabled={!selectedTaskIds.length}>إضافة البلوك</button>
            </div>
          </form>
        )}

        {blocks.length > 0 && (
          <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800 text-xs">
            {blocks.map((b) => {
              const win = preSolve.windows[b.id];
              return (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div>
                    <span className="font-semibold text-slate-100">{b.name || b.id}</span>
                    <span className="ms-2 text-slate-400">
                      [{b.mode}] · جانب: {b.side ?? 'E'}
                      {win ? ` · النطاق: [${win.earliestPos}..${win.latestPos}]` : ''}
                      {(b.requiredCapabilities?.length ?? 0) > 0 ? ` · مرافق: ${b.requiredCapabilities!.join(', ')}` : ''}
                    </span>
                  </div>
                  {!readOnly && (
                    <button type="button" className="text-rose-300 underline" onClick={() => removeBlock(b.id)}>{t('Delete')}</button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">تشغيل محسّن القيود والبلوكات (Block & Layout Optimizer)</h2>
            <p className="text-xs text-slate-400">يحترم القفل الجزئي، الجانب L/R، المرافق، التزامن بين الجانبين، وسقف التعديلات المسموح (Min-Moves).</p>
          </div>
          <div className="flex items-end gap-2">
            <label className="space-y-1 text-xs">
              <span className="text-slate-400">أقصى عدد حركات (اختياري)</span>
              <input className={inputClass} type="number" min={0} value={maxMoves} onChange={(e) => setMaxMoves(e.target.value)} placeholder="غير محدود" />
            </label>
            <button type="button" className={buttonClass} onClick={() => setPreviewOpen(true)}>معاينة التوازن</button>
          </div>
        </div>

        {optimization && (
          <div className="space-y-3 pt-2 text-xs">
            <Banner tone={optimization.ok ? 'ok' : 'warn'}>
              عنق الزجاجة: <strong>{formatNumber(optimization.bottleneckSec, 1)}s</strong> · وقت الانتظار المخفي L/R: <strong>{formatNumber(optimization.totalWaitSec, 1)}s</strong> · عدد الحركات: <strong>{optimization.movesCount}</strong>
            </Banner>
            {optimization.suggestions.map((s, idx) => (
              <Banner key={idx} tone="info">{s.message}</Banner>
            ))}
            <div className="overflow-x-auto rounded-lg border border-slate-800">
              <table className="w-full text-start">
                <thead className="bg-slate-900 text-slate-400">
                  <tr>
                    <th className="p-2">المحطة</th>
                    <th className="p-2">الجانب</th>
                    <th className="p-2">البلوك</th>
                    <th className="p-2">البداية ← النهاية</th>
                    <th className="p-2">انتظار L/R</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {optimization.schedule.map((row) => (
                    <tr key={row.blockId}>
                      <td className="p-2 font-medium">{row.stationCode}</td>
                      <td className="p-2">{row.side}</td>
                      <td className="p-2">{row.pinned ? '🔒 ' : ''}{row.label}</td>
                      <td className="p-2 tabular-nums">{row.startSec.toFixed(1)}s → {row.endSec.toFixed(1)}s</td>
                      <td className="p-2 tabular-nums text-amber-300">{row.waitSec > 0 ? `${row.waitSec.toFixed(1)}s` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!readOnly && optimization.schedule.length > 0 && (
              <div className="flex gap-2">
                <button
                  type="button"
                  className={buttonClass}
                  onClick={() => {
                    onChange({ ...project, tasks: optimization.updatedTasks }, 'Applied block & layout optimization');
                    setPreviewOpen(false);
                  }}
                >
                  اعتماد التوزيع على الخط
                </button>
                <button type="button" className={ghostButtonClass} onClick={() => setPreviewOpen(false)}>{t('Close')}</button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
