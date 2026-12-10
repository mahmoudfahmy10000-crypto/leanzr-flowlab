/**
 * Structured Line Layout & Work Block Builder.
 * Lets the IE engineer configure Single / Two-Sided / U-Cell layouts, station sides (L/R),
 * mounted utilities/fixtures, partial-locked pinned blocks, atomic movable blocks,
 * before/after windows, and run the constraint-aware block optimizer with live feedback.
 */
import React, { useMemo, useState } from 'react';
import type { ErgonomicRating, FlowProject, LayoutType, LineSide, ProductOrientation, WorkBlock, Workstation, WorkZone } from '../types/flowlab.ts';
import { runBlockLayoutOptimization, stationPosition, stationSide, validateBeforeSolve, type BalancingStrategy } from '../utils/block-constraints.ts';
import { analyzeMixedModelDrift, balanceOfflineFeeders, cleanTimeStudyReadings, computeUCellCrossOver, explainDeadlocks, generateFlexManningTable, generateRampUpPlan, findMinDisruptionPlan, simulateLineVariability, solveBottleneckKaizenOptions, suggestAutoClusters } from '../utils/line-balancing-automation.ts';
import { Banner, buttonClass, Field, ghostButtonClass, inputClass } from './Shell.tsx';
import { useI18n } from '../i18n/index.tsx';
import { ErgoRotationPanel } from './ErgoRotationPanel.tsx';
import { FmeaPanel } from './FmeaPanel.tsx';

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
  const [blockOrientation, setBlockOrientation] = useState<ProductOrientation>('any');
  const [blockZone, setBlockZone] = useState<WorkZone>('any');
  const [canMoveOffline, setCanMoveOffline] = useState(false);
  const [autoOfflineOverTakt, setAutoOfflineOverTakt] = useState(false);
  const [blockToolId, setBlockToolId] = useState('');
  const [blockErgo, setBlockErgo] = useState<ErgonomicRating>('low');
  const [blockQaRole, setBlockQaRole] = useState<'none' | 'critical' | 'inspection' | 'cover'>('none');
  const [blockEveryN, setBlockEveryN] = useState<string>('1');
  const [strategy, setStrategy] = useState<BalancingStrategy>('auto');
  const [showAutomation, setShowAutomation] = useState(false);
  const [studyInput, setStudyInput] = useState('');
  const [studyTargetTaskId, setStudyTargetTaskId] = useState<string>(project.tasks[0]?.id ?? '');
  const effectiveStudyTaskId = project.tasks.some((x) => x.id === studyTargetTaskId) ? studyTargetTaskId : (project.tasks[0]?.id ?? '');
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
      autoOfflineOverTakt,
      strategy,
    }) : null),
    [previewOpen, project, taktSeconds, maxMoves, autoOfflineOverTakt, strategy],
  );
  const feederBenches = useMemo(
    () => (optimization ? balanceOfflineFeeders(optimization.offlineBlocks, taktSeconds) : []),
    [optimization, taktSeconds],
  );
  const uCellPairs = useMemo(
    () => (optimization && layoutType === 'u-cell'
      ? computeUCellCrossOver(optimization.stationFinishSec, project.stations, taktSeconds, project.layout?.stepWalkSec ?? 2.5)
      : []),
    [optimization, layoutType, project.stations, taktSeconds, project.layout?.stepWalkSec],
  );
  const rampUpStages = useMemo(
    () => (showAutomation ? generateRampUpPlan(project, taktSeconds) : []),
    [showAutomation, project, taktSeconds],
  );
  const flexManning = useMemo(
    () => (showAutomation ? generateFlexManningTable(project, taktSeconds) : []),
    [showAutomation, project, taktSeconds],
  );
  const cleanedStudy = useMemo(() => {
    const nums = studyInput.split(/[\s,،]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    return nums.length ? cleanTimeStudyReadings(nums) : null;
  }, [studyInput]);
  const deadlockFixes = useMemo(() => explainDeadlocks(preSolve, project), [preSolve, project]);
  const autoClusters = useMemo(() => suggestAutoClusters(project), [project]);
  const mixedModel = useMemo(
    () => (showAutomation ? analyzeMixedModelDrift(project, taktSeconds) : null),
    [showAutomation, project, taktSeconds],
  );
  const variability = useMemo(
    () => (optimization ? simulateLineVariability(optimization.stationFinishSec, project.stations, taktSeconds, 10, 120) : null),
    [optimization, project.stations, taktSeconds],
  );
  const kaizenOptions = useMemo(
    () => (optimization && !optimization.ok ? solveBottleneckKaizenOptions(project, taktSeconds) : []),
    [optimization, project, taktSeconds],
  );
  const minDisruption = useMemo(
    () => (showAutomation ? findMinDisruptionPlan(project, taktSeconds) : null),
    [showAutomation, project, taktSeconds],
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

  const patchLayout = (patch: Partial<NonNullable<FlowProject['layout']>>) => {
    onChange({ ...project, layout: { ...(project.layout ?? { type: layoutType }), ...patch } }, 'Updated layout constraints');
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
      orientation: blockOrientation,
      zone: blockZone,
      canMoveOffline,
      toolId: blockToolId.trim() || undefined,
      ergonomics: blockErgo,
      qaRole: blockQaRole,
      everyNUnits: Math.max(1, Number(blockEveryN) || 1),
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
    setBlockOrientation('any');
    setBlockZone('any');
    setCanMoveOffline(false);
    setBlockToolId('');
    setBlockErgo('low');
    setBlockQaRole('none');
    setBlockEveryN('1');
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

        <div className="grid gap-3 sm:grid-cols-4 rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-400">زمن تبديل العدة في المحطة (ثانية)</span>
            <input
              type="number"
              min={0}
              step={0.5}
              disabled={readOnly}
              className={inputClass}
              value={project.layout?.toolChangeSec ?? 0}
              onChange={(e) => patchLayout({ toolChangeSec: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">سقف البلوكات عالية الإجهاد لكل محطة</span>
            <input
              type="number"
              min={0}
              disabled={readOnly}
              className={inputClass}
              value={project.layout?.maxHighErgoPerStation ?? ''}
              placeholder="غير محدود"
              onChange={(e) => patchLayout({ maxHighErgoPerStation: e.target.value ? Math.max(1, Number(e.target.value)) : undefined })}
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">زمن الالتفاف/المشي U-Cell (ثانية)</span>
            <input
              type="number"
              min={0}
              step={0.5}
              disabled={readOnly}
              className={inputClass}
              value={project.layout?.stepWalkSec ?? 2.5}
              onChange={(e) => patchLayout({ stepWalkSec: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">حد طول المحطة على السير (Pitch ث)</span>
            <input
              type="number"
              min={0}
              disabled={readOnly}
              className={inputClass}
              value={project.layout?.conveyorPitchSec ?? ''}
              placeholder="اختياري"
              onChange={(e) => patchLayout({ conveyorPitchSec: e.target.value ? Math.max(1, Number(e.target.value)) : undefined })}
            />
          </label>
        </div>

        {!preSolve.ok && (
          <div className="space-y-2">
            {preSolve.issues.map((issue, idx) => (
              <Banner key={`${issue.code}-${idx}`} tone="danger">{issue.message}</Banner>
            ))}
            {deadlockFixes.length > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-xs space-y-1">
                <div className="font-semibold text-amber-300">اقتراح فك التشابك التلقائي (Deadlock Explainer):</div>
                {deadlockFixes.map((fix, idx) => (
                  <div key={idx} className="text-amber-100">• {fix.action}</div>
                ))}
              </div>
            )}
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
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400">وضعية المنتج</span>
                      <select
                        disabled={readOnly}
                        className={inputClass}
                        value={st.orientation ?? 'any'}
                        onChange={(e) => patchStation(st.id, { orientation: e.target.value as ProductOrientation })}
                      >
                        <option value="any">أي وضعية</option>
                        <option value="upright">واقف (Upright)</option>
                        <option value="back">على الضهر (Back)</option>
                        <option value="bottom">سفلي (Bottom)</option>
                        <option value="tilted">مائل (Tilted)</option>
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
            <Field label="وضعية المنتج المطلوبة">
              <select className={inputClass} value={blockOrientation} onChange={(e) => setBlockOrientation(e.target.value as ProductOrientation)}>
                <option value="any">أي وضعية</option>
                <option value="upright">واقف (Upright)</option>
                <option value="back">على الضهر (Back)</option>
                <option value="bottom">سفلي (Bottom)</option>
                <option value="tilted">مائل (Tilted)</option>
              </select>
            </Field>
            <Field label="منطقة العمل (منع تصادم L/R)">
              <select className={inputClass} value={blockZone} onChange={(e) => setBlockZone(e.target.value as WorkZone)}>
                <option value="any">أي منطقة</option>
                <option value="top">علوي (Top)</option>
                <option value="bottom">سفلي (Bottom)</option>
                <option value="front">أمامي (Front)</option>
                <option value="back">خلفي (Back)</option>
                <option value="inside">داخلي (Inside)</option>
              </select>
            </Field>
            <label className="flex items-end gap-2 pb-2 text-slate-200">
              <input type="checkbox" checked={canMoveOffline} onChange={(e) => setCanMoveOffline(e.target.checked)} />
              <span>قابل للفصل كـ Sub-Assembly خارج السير</span>
            </label>
            <Field label="العدة الأساسية (Tool ID)">
              <input className={inputClass} value={blockToolId} onChange={(e) => setBlockToolId(e.target.value)} placeholder="مثال: air_gun_8mm" />
            </Field>
            <Field label="مستوى الإجهاد البدني">
              <select className={inputClass} value={blockErgo} onChange={(e) => setBlockErgo(e.target.value as ErgonomicRating)}>
                <option value="low">منخفض (Low)</option>
                <option value="moderate">متوسط (Moderate)</option>
                <option value="high">عالي / رفع ثقيل (High)</option>
              </select>
            </Field>
            <Field label="دور الجودة (Poka-Yoke)">
              <select className={inputClass} value={blockQaRole} onChange={(e) => setBlockQaRole(e.target.value as 'none' | 'critical' | 'inspection' | 'cover')}>
                <option value="none">عادي</option>
                <option value="critical">عملية حرجة (تحتاج فحص)</option>
                <option value="inspection">فحص جودة (قبل التقفيل تلقائياً)</option>
                <option value="cover">تقفيل / غطاء نهائي</option>
              </select>
            </Field>
            <Field label="التكرار الدوري (كل كام قطعة؟ 1 = كل قطعة)">
              <input type="number" min={1} className={inputClass} value={blockEveryN} onChange={(e) => setBlockEveryN(e.target.value)} />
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

        {!readOnly && autoClusters.length > 0 && (
          <div className="rounded-lg border border-indigo-500/40 bg-indigo-950/30 p-3 space-y-2 text-xs">
            <div className="font-semibold text-indigo-300">تجميع تلقائي مقترح للبلوكات (نفس العدة والجانب — Auto-Cluster):</div>
            <div className="flex flex-wrap gap-2">
              {autoClusters.map((cl) => (
                <button
                  key={cl.id}
                  type="button"
                  className="rounded-lg border border-indigo-400/50 bg-indigo-500/15 px-2.5 py-1 text-indigo-100 hover:bg-indigo-500/25"
                  onClick={() => {
                    const nb: WorkBlock = {
                      id: `blk_${crypto.randomUUID().slice(0, 8)}`,
                      name: cl.suggestedName,
                      parentTaskIds: cl.taskIds,
                      mode: 'atomic',
                      side: cl.side,
                      toolId: cl.sharedTool,
                    };
                    onChange({ ...project, workBlocks: [...blocks, nb] }, `Auto-clustered ${cl.suggestedName}`);
                  }}
                >
                  + {cl.suggestedName} (وفر ~{cl.estimatedSavedSec}s)
                </button>
              ))}
            </div>
          </div>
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
                      {b.orientation && b.orientation !== 'any' ? ` · وضعية: ${b.orientation}` : ''}
                      {b.zone && b.zone !== 'any' ? ` · منطقة: ${b.zone}` : ''}
                      {b.canMoveOffline ? ' · قابل للـ Sub-Assembly' : ''}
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
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex items-center gap-1.5 pb-2 text-xs text-slate-300">
              <input type="checkbox" checked={autoOfflineOverTakt} onChange={(e) => setAutoOfflineOverTakt(e.target.checked)} />
              <span>فصل التجميع الفرعي خارج السير عند تجاوز التاكت</span>
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-slate-400">الاستراتيجية</span>
              <select className={inputClass} value={strategy} onChange={(e) => setStrategy(e.target.value as BalancingStrategy)}>
                <option value="auto">أوتوماتيك (أفضل 4 خوارزميات)</option>
                <option value="rpw">RPW (الأوزان الموضعية)</option>
                <option value="largest_first">الأطول أولاً</option>
                <option value="critical_path">المسار الحرج</option>
                <option value="min_moves">أقل عدد حركات</option>
              </select>
            </label>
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
              الاستراتيجية الفائزة: <strong>{optimization.winningStrategy}</strong> · عنق الزجاجة: <strong>{formatNumber(optimization.bottleneckSec, 1)}s</strong> · انتظار L/R: <strong>{formatNumber(optimization.totalWaitSec, 1)}s</strong> · تبديل عدة: <strong>{formatNumber(optimization.totalToolChangeSec, 1)}s</strong> · وفر تداخل الماكينة: <strong>{formatNumber(optimization.totalOverlapSavedSec, 1)}s</strong> · الحركات: <strong>{optimization.movesCount}</strong>
            </Banner>
            {optimization.suggestions.map((s, idx) => (
              <Banner key={idx} tone="info">{s.message}</Banner>
            ))}
            {kaizenOptions.length > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 space-y-1.5">
                <div className="font-semibold text-amber-300">كاسر عنق الزجاجة التلقائي (مرتّب من الأرخص للأغلى — Auto-Kaizen):</div>
                {kaizenOptions.map((opt) => (
                  <div key={opt.rank} className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-950/60 px-2.5 py-1.5 text-[11px]">
                    <span>
                      <strong className="text-amber-200">الحل {opt.rank} ({opt.costTier}):</strong> {opt.title} — {opt.detail}
                    </span>
                    <span className={opt.meetsTakt ? 'font-semibold text-emerald-300' : 'text-amber-300'}>
                      {opt.resultingBottleneckSec}s {opt.meetsTakt ? '✓ تحت التاكت' : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {optimization.zoneCollisions.map((zc, idx) => (
              <Banner key={`zc-${idx}`} tone="warn">
                تعارض منطقة عمل ({zc.zone}) في الموضع #{zc.position}: البلوك ({zc.blockLabel}) في {zc.stationCode} انتظر {zc.waitSec.toFixed(1)}ث حتى انتهاء ({zc.delayedByBlockLabel}).
              </Banner>
            ))}
            {optimization.offlineBlocks.length > 0 && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/30 p-3 space-y-1">
                <div className="font-semibold text-emerald-300">طرابيزة التجميع الفرعي خارج السير (Offline Feeder):</div>
                <div className="flex flex-wrap gap-2">
                  {optimization.offlineBlocks.map((ob) => (
                    <span key={ob.blockId} className="rounded bg-emerald-500/20 px-2 py-0.5 text-emerald-200">
                      {ob.label} ({ob.durationSec}s)
                    </span>
                  ))}
                </div>
                {feederBenches.length > 0 && (
                  <div className="pt-2 space-y-1 text-[11px] text-emerald-100">
                    <div className="font-semibold">توازن طرابيزات التغذية المطلوب ({feederBenches.length} عامل تغذية):</div>
                    {feederBenches.map((fb) => (
                      <div key={fb.benchIndex}>
                        {fb.label}: {fb.blocks.map((b) => b.label).join(' + ')} — {fb.totalSec}s ({fb.utilizationPercent}%)
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {uCellPairs.length > 0 && (
              <div className="rounded-lg border border-cyan-500/40 bg-cyan-950/30 p-3 space-y-1">
                <div className="font-semibold text-cyan-300">أتمتة ربط ضلعي الـ U-Cell (وفر {uCellPairs.length} عامل):</div>
                {uCellPairs.map((pair, idx) => (
                  <div key={idx} className="text-[11px] text-cyan-100">
                    {pair.entryStationCode} ↔ {pair.exitStationCode}: إجمالي {pair.combinedSec}s (شامل {pair.turnWalkSec}s التفاف · {pair.utilizationPercent}% من التاكت)
                  </div>
                ))}
              </div>
            )}
            {variability && variability.theoreticalHourly > 0 && (
              <div className="rounded-lg border border-violet-500/40 bg-violet-950/30 p-3 space-y-1">
                <div className="font-semibold text-violet-300">
                  محاكاة التباين الحقيقي (120 دورة ±10%): النظري {variability.theoreticalHourly} قطعة/س ← الفعلي {variability.effectiveHourly} قطعة/س (فاقد تباين {variability.variabilityLossPercent}%)
                </div>
                {variability.recommendedBuffers.map((buf, idx) => (
                  <div key={idx} className="text-[11px] text-violet-100">• {buf.reason}</div>
                ))}
              </div>
            )}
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
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">أتمتة التوازن الذكية (Flex-Manning · Ramp-Up · Time Study)</h2>
            <p className="text-xs text-slate-400">توليد جدول القوى العاملة المرن وخطة تدرّج العامل الجديد وتنظيف قراءات دراسة الوقت بضغطة زر.</p>
          </div>
          <button type="button" className={buttonClass} onClick={() => setShowAutomation((v) => !v)}>
            {showAutomation ? 'إخفاء الجداول الآلية' : 'توليد Flex-Manning و Ramp-Up'}
          </button>
        </div>

        {showAutomation && (
          <div className="grid gap-4 lg:grid-cols-2 text-xs">
            <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
              <div className="font-semibold text-cyan-300">جدول القوى العاملة المرن (Auto Flex-Manning)</div>
              <table className="w-full text-start">
                <thead className="text-slate-400">
                  <tr>
                    <th className="p-1.5">المستوى</th>
                    <th className="p-1.5">التاكت</th>
                    <th className="p-1.5">محطات</th>
                    <th className="p-1.5">قطعة/ساعة</th>
                    <th className="p-1.5">الكفاءة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {flexManning.map((row) => (
                    <tr key={row.label}>
                      <td className="p-1.5">{row.label}</td>
                      <td className="p-1.5 tabular-nums">{row.targetTaktSec}s</td>
                      <td className="p-1.5 tabular-nums">{row.activeStations}{row.offlineCount ? ` (+${row.offlineCount} فرعي)` : ''}</td>
                      <td className="p-1.5 tabular-nums">{row.hourlyOutput}</td>
                      <td className="p-1.5 tabular-nums">{row.efficiencyPercent}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
              <div className="font-semibold text-amber-300">خطة تدرّج العامل الجديد / الموديل الجديد (Auto Ramp-Up)</div>
              <table className="w-full text-start">
                <thead className="text-slate-400">
                  <tr>
                    <th className="p-1.5">المرحلة</th>
                    <th className="p-1.5">عنق الزجاجة</th>
                    <th className="p-1.5">قطعة/ساعة</th>
                    <th className="p-1.5">عمالة دعم مطلوبة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {rampUpStages.map((st) => (
                    <tr key={st.id}>
                      <td className="p-1.5">{st.label}</td>
                      <td className="p-1.5 tabular-nums">{st.effectiveBottleneckSec}s</td>
                      <td className="p-1.5 tabular-nums">{st.hourlyOutput}</td>
                      <td className="p-1.5 tabular-nums">{st.extraSupportOperators > 0 ? `+${st.extraSupportOperators} عامل` : 'لا يوجد'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {minDisruption && (
              <div className="lg:col-span-2 space-y-2 rounded-lg border border-cyan-500/40 bg-cyan-950/20 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-cyan-300">
                    أقل هزّة في الخط (Smart Min-Disruption): {minDisruption.minMovesRequired} نقلة فقط ← عنق الزجاجة {minDisruption.resultingBottleneckSec}s {minDisruption.found ? '✓' : ''}
                  </div>
                  {!readOnly && minDisruption.movedBlocks.length > 0 && (
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => onChange({ ...project, tasks: minDisruption.updatedTasks }, `Smart Min-Disruption (${minDisruption.minMovesRequired} moves)`)}
                    >
                      تطبيق أقل نقلات
                    </button>
                  )}
                </div>
                {minDisruption.movedBlocks.length === 0 ? (
                  <div className="text-slate-400">لا توجد نقلات مطلوبة حالياً.</div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {minDisruption.movedBlocks.map((mv) => (
                      <span key={mv.blockId} className="rounded bg-cyan-500/15 px-2 py-0.5 text-cyan-200">
                        انقل ({mv.label}): {mv.fromStationCode} ← {mv.toStationCode}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {mixedModel && mixedModel.hasMultipleModels && (
              <div className="lg:col-span-2 space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
                <div className="font-semibold text-emerald-300">تتابع الموديلات ومنع انزلاق السير (Mixed-Model Drift & Auto Heijunka)</div>
                <div className="text-slate-300">
                  تسلسل الإطلاق المقترح (Heijunka): <strong className="text-cyan-300">{mixedModel.heijunkaSequence.join(' ← ')}</strong>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {mixedModel.stationDrifts.map((d) => (
                    <span key={d.stationId} className={`rounded px-2 py-1 ${d.atRisk ? 'bg-rose-500/20 text-rose-200' : 'bg-slate-800 text-slate-300'}`}>
                      {d.stationCode}: أسوأ موديل ({d.worstModelName}) = {d.worstModelSec}s
                      {d.threeConsecutiveDriftSec > 0 ? ` · انزلاق 3 قطع متتالية: +${d.threeConsecutiveDriftSec}s` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {!readOnly && project.tasks.length > 0 && (
          <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 space-y-2 text-xs">
            <div className="font-semibold text-slate-200">تحديث زمن عملية من قراءات دراسة الوقت (تنظيف الشواذ تلقائياً IQR)</div>
            <div className="grid gap-2 sm:grid-cols-3">
              <select className={inputClass} value={effectiveStudyTaskId} onChange={(e) => setStudyTargetTaskId(e.target.value)}>
                {project.tasks.map((task) => <option key={task.id} value={task.id}>{task.code} · {task.name} ({task.duration}s)</option>)}
              </select>
              <input
                className={inputClass}
                value={studyInput}
                onChange={(e) => setStudyInput(e.target.value)}
                placeholder="قراءات بالثواني: 22, 23, 21, 58, 22, 24"
              />
              <button
                type="button"
                className={buttonClass}
                disabled={!cleanedStudy || !effectiveStudyTaskId}
                onClick={() => {
                  if (!cleanedStudy || !effectiveStudyTaskId) return;
                  onChange({
                    ...project,
                    tasks: project.tasks.map((task) => (task.id === effectiveStudyTaskId ? { ...task, duration: cleanedStudy.p80Sec } : task)),
                  }, `Updated duration from cleaned Time Study (P80=${cleanedStudy.p80Sec}s)`);
                  setStudyInput('');
                  setPreviewOpen(true);
                }}
              >
                اعتماد زمن P80 وإعادة التوازن
              </button>
            </div>
            {cleanedStudy && (
              <div className="text-slate-400">
                المتوسط النظيف: <strong className="text-slate-200">{cleanedStudy.meanSec}s</strong> · زمن P80: <strong className="text-cyan-300">{cleanedStudy.p80Sec}s</strong>
                {cleanedStudy.outliers.length > 0 && <> · تم استبعاد قراءات شاذة: <strong className="text-amber-300">{cleanedStudy.outliers.join(', ')}</strong></>}
              </div>
            )}
          </div>
        )}
        <ErgoRotationPanel project={project} />
        <FmeaPanel project={project} />
      </section>
    </div>
  );
}
