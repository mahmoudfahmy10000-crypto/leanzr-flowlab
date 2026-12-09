/**
 * Zero-Teardown Changeover Engine (محرك التحول السلس بين الموديلات):
 * Solves switching between models (e.g. Top Load 40 ops -> Front Load 50 or 20 ops)
 * without tearing down the line:
 * 1. Classifies stations into Common Core, Flex/Accordion Zones, and SMED Quick-Swap.
 * 2. Compares 3 changeover strategies (Full Drain vs. Rolling Wave vs. Break-Aligned Wave).
 * 3. Computes minute-by-minute Rolling Wave timeline, Pit-Crew external prep timing,
 *    and gradual crew entry/exit schedule.
 */
import type { Workstation } from '../types/flowlab.ts';
import { stationPosition } from './block-constraints.ts';

export type ChangeoverZoneKind = 'common_core' | 'flex_accordion' | 'smed_swap';

export interface SmedStationConfig {
  stationId: string;
  internalSetupSec: number; // time the station actually pauses when the flag unit arrives
  externalSetupSec: number; // prep done offline/line-side by Pit-Crew BEFORE the flag arrives
  fixtureNote?: string;
}

export interface ChangeoverPlanInput {
  fromModelName: string;
  toModelName: string;
  stations: Workstation[];
  taktSeconds: number;
  fromOperators: number;
  toOperators: number;
  smedStations: SmedStationConfig[];
  /** Minutes from shift start when scheduled break occurs (used for Break-Aligned Wave). */
  breakStartsAtMinute?: number;
  /** How long the break lasts. The heaviest setup can only hide inside it if it fits. */
  breakDurationMinutes?: number;
  /** The line's own bottleneck cycle. A stop costs the units the line would have made, not the takt. */
  lineCycleSeconds?: number;
  /** Optional selling price / unit value for financial loss comparison. */
  unitValue?: number;
  /** How many stations ahead the 2-person SMED Pit-Crew preps racks/fixtures. */
  pitCrewLeadStations?: number;
}

export interface StationZoneAssignment {
  stationId: string;
  stationCode: string;
  position: number;
  zone: ChangeoverZoneKind;
  internalSetupSec: number;
  externalSetupSec: number;
  crewAction: string;
  fixtureNote?: string;
}

export interface ChangeoverScenarioComparison {
  id: 'drain_fill' | 'rolling_wave' | 'break_aligned';
  title: string;
  lostMinutes: number;
  lostUnits: number;
  lostMoney: number | null;
  savedUnitsVsDrain: number;
  recommended: boolean;
  summary: string;
}

export interface WaveTimelineRow {
  position: number;
  stationCode: string;
  zone: ChangeoverZoneKind;
  pitCrewPrepAtMin: number;
  flagArrivesAtMin: number;
  internalSetupSec: number;
  crewAction: string;
}

export interface ChangeoverPlanResult {
  totalStations: number;
  commonCoreCount: number;
  flexAccordionCount: number;
  smedSwapCount: number;
  crewDelta: number; // positive = adding crew, negative = releasing crew
  heaviestSmedStationCode: string | null;
  heaviestSmedPosition: number | null;
  recommendedLastUnitMinute: number | null;
  /** The seconds one unit is worth when a stop is charged: the takt, or the slower line cycle. */
  lossBaseSeconds: number;
  lossBasis: 'takt' | 'line_cycle';
  zones: StationZoneAssignment[];
  scenarios: ChangeoverScenarioComparison[];
  waveTimeline: WaveTimelineRow[];
  smedChecklist: string[];
}

export function buildChangeoverPlan(input: ChangeoverPlanInput): ChangeoverPlanResult {
  const ordered = input.stations
    .map((st, idx) => ({ st, pos: stationPosition(st, idx) }))
    .sort((a, b) => a.pos - b.pos);

  const n = ordered.length;
  const takt = Math.max(1, input.taktSeconds || 40);
  // A stopped line loses the units it would have built: one per takt, or one per its own cycle
  // when the line runs slower than takt. Charging takt on a slow line overstates the loss.
  const lineCycle = typeof input.lineCycleSeconds === 'number' && Number.isFinite(input.lineCycleSeconds) && input.lineCycleSeconds > 0
    ? input.lineCycleSeconds : 0;
  const lossBase = Math.max(takt, lineCycle);
  const lossBasis: 'takt' | 'line_cycle' = lineCycle > takt + 1e-9 ? 'line_cycle' : 'takt';
  const fromOps = Math.max(1, Math.round(input.fromOperators || n || 1));
  const toOps = Math.max(1, Math.round(input.toOperators || fromOps));
  const crewDelta = toOps - fromOps;
  const leadStations = Math.max(1, input.pitCrewLeadStations ?? 3);

  const smedMap = new Map<string, SmedStationConfig>(
    input.smedStations.filter((s) => s.internalSetupSec > 0 || s.externalSetupSec > 0).map((s) => [s.stationId, s]),
  );

  // Determine how many flex/accordion stations absorb the crew delta without touching the Common Core.
  const flexTargetCount = Math.min(
    Math.max(0, n - smedMap.size),
    crewDelta < 0 ? Math.abs(crewDelta) * 2 : Math.abs(crewDelta),
  );

  // Pick non-SMED stations near the tail/middle for Flex Accordion zones so anchor/front stations stay untouched.
  const nonSmedIds = ordered.filter((o) => !smedMap.has(o.st.id)).map((o) => o.st.id);
  const flexSet = new Set<string>(nonSmedIds.slice(Math.max(0, nonSmedIds.length - flexTargetCount)));

  const zones: StationZoneAssignment[] = ordered.map(({ st, pos }, idx) => {
    const smed = smedMap.get(st.id);
    if (smed) {
      return {
        stationId: st.id,
        stationCode: st.code,
        position: pos,
        zone: 'smed_swap',
        internalSetupSec: smed.internalSetupSec,
        externalSetupSec: smed.externalSetupSec,
        fixtureNote: smed.fixtureNote,
        crewAction: `تبديل سريع SMED (${smed.internalSetupSec}ث داخلي / ${smed.externalSetupSec}ث تحضير خارجي)${smed.fixtureNote ? ` — ${smed.fixtureNote}` : ''}`,
      };
    }
    if (flexSet.has(st.id)) {
      const action = crewDelta < 0
        ? (idx % 2 === 0
            ? 'منطقة انكماش: العامل يضم المحطة المجاورة بعد مرور الموجة'
            : 'منطقة انكماش: خروج عامل فوراً إلى Offline Feeder / التحضير بعد مرور الموجة')
        : 'جيب توسّع: دخول عامل إضافي تدريجياً ورا الموجة بدون إيقاف السير';
      return {
        stationId: st.id,
        stationCode: st.code,
        position: pos,
        zone: 'flex_accordion',
        internalSetupSec: 0,
        externalSetupSec: 0,
        crewAction: action,
      };
    }
    return {
      stationId: st.id,
      stationCode: st.code,
      position: pos,
      zone: 'common_core',
      internalSetupSec: 0,
      externalSetupSec: 0,
      crewAction: 'القلب المشترك — يستمر بدون أي تغيير في العدة أو العامل',
    };
  });

  const smedZones = zones.filter((z) => z.zone === 'smed_swap').sort((a, b) => b.internalSetupSec - a.internalSetupSec);
  const heaviest = smedZones[0] ?? null;
  const secondHeaviest = smedZones[1] ?? null;
  const maxInternalSec = heaviest?.internalSetupSec ?? 60;
  const secondInternalSec = secondHeaviest?.internalSetupSec ?? 0;

  // Scenario 1: Full Drain & Fill (loses N * takt to empty conveyor + heaviest setup)
  const drainSec = n * takt + maxInternalSec;
  const drainMin = Number((drainSec / 60).toFixed(1));
  const drainUnits = Math.max(1, Math.ceil(drainSec / lossBase));

  // Scenario 2: Rolling Wave (only pauses for the single slowest internal setup station!)
  const waveSec = maxInternalSec;
  const waveMin = Number((waveSec / 60).toFixed(1));
  const waveUnits = Math.ceil(waveSec / lossBase);

  // Scenario 3: Break-Aligned Rolling Wave (heaviest SMED station swaps during scheduled break!)
  const breakMin = typeof input.breakStartsAtMinute === 'number' && input.breakStartsAtMinute > 0
    ? input.breakStartsAtMinute
    : 180;
  const heaviestPos = heaviest ? heaviest.position : Math.max(1, Math.ceil(n / 2));
  const travelToHeaviestMin = ((heaviestPos - 1) * takt) / 60;
  const recommendedLastUnitMinute = Math.max(0, Number((breakMin - travelToHeaviestMin).toFixed(1)));
  // The heaviest setup only hides inside the break if the break is long enough; anything past
  // the end of the break stops the line and is charged as lost time.
  const breakWindowSec = (typeof input.breakDurationMinutes === 'number' && input.breakDurationMinutes > 0
    ? input.breakDurationMinutes : 15) * 60;
  const breakOverflowSec = Math.max(0, maxInternalSec - breakWindowSec);
  const breakSec = breakOverflowSec + secondInternalSec;
  const breakMinLost = Number((breakSec / 60).toFixed(1));
  const breakUnits = Math.ceil(breakSec / lossBase);

  const moneyOf = (units: number) =>
    typeof input.unitValue === 'number' && input.unitValue > 0 ? Number((units * input.unitValue).toFixed(0)) : null;

  const scenarios: ChangeoverScenarioComparison[] = [
    {
      id: 'drain_fill',
      title: 'تفريغ كامل للسير (Full Drain & Fill)',
      lostMinutes: drainMin,
      lostUnits: drainUnits,
      lostMoney: moneyOf(drainUnits),
      savedUnitsVsDrain: 0,
      recommended: false,
      summary: `توقّف دخول ${input.fromModelName} حتى خروج آخر قطعة من ${n} محطة ثم التبديل — أعلى خسارة في الوردية.`,
    },
    {
      id: 'rolling_wave',
      title: 'الموجة المتدحرجة (Rolling Wave + Pit-Crew)',
      lostMinutes: waveMin,
      lostUnits: waveUnits,
      lostMoney: moneyOf(waveUnits),
      savedUnitsVsDrain: Math.max(0, drainUnits - waveUnits),
      recommended: !heaviest,
      summary: `إدخال عربة فاصلة مع فريق تحضير يسبق الموجة بـ ${leadStations} محطات — يوفّر ${Math.max(0, drainUnits - waveUnits)} قطعة مقارنة بالتفريغ الكامل.`,
    },
    {
      id: 'break_aligned',
      title: 'موجة مضبوطة على البريك (Break-Aligned Wave)',
      lostMinutes: breakMinLost,
      lostUnits: breakUnits,
      lostMoney: moneyOf(breakUnits),
      savedUnitsVsDrain: Math.max(0, drainUnits - breakUnits),
      recommended: Boolean(heaviest),
      summary: breakSec <= 0
        ? `إدخال آخر قطعة من ${input.fromModelName} عند الدقيقة ${recommendedLastUnitMinute} لتصل الموجة لأثقل محطة تبديل (${heaviest?.stationCode ?? 'المنتصف'}) لحظة البريك — خسارة صفر لأن التجهيز الأثقل (${Number((maxInternalSec / 60).toFixed(1))} دقيقة) داخل في البريك (${Number((breakWindowSec / 60).toFixed(1))} دقيقة).`
        : `إدخال آخر قطعة من ${input.fromModelName} عند الدقيقة ${recommendedLastUnitMinute}: التجهيز الأثقل (${Number((maxInternalSec / 60).toFixed(1))} دقيقة) مش داخل في البريك (${Number((breakWindowSec / 60).toFixed(1))} دقيقة)، فالفاقد ${Number((breakOverflowSec / 60).toFixed(1))} دقيقة زيادة على تجهيز المحطة التانية (${Number((secondInternalSec / 60).toFixed(1))} دقيقة).`,
    },
  ];

  const waveTimeline: WaveTimelineRow[] = zones.map((z, idx) => {
    const arriveMin = Number(((idx * takt) / 60).toFixed(1));
    const prepMin = Math.max(0, Number((((idx - leadStations) * takt) / 60).toFixed(1)));
    return {
      position: z.position,
      stationCode: z.stationCode,
      zone: z.zone,
      pitCrewPrepAtMin: prepMin,
      flagArrivesAtMin: arriveMin,
      internalSetupSec: z.internalSetupSec,
      crewAction: z.crewAction,
    };
  });

  const smedChecklist: string[] = [
    `ضع عربة/كارت فاصل ملون خلف آخر قطعة من (${input.fromModelName}) قبل دخول أول قطعة من (${input.toModelName}).`,
    `وجّه فريق التحضير الخارجي (2 مغذّيين Pit-Crew) لبدء تجهيز خامات وعدة (${input.toModelName}) قبل الموجة بـ ${leadStations} محطات.`,
    ...(heaviest
      ? [`أثقل محطة تبديل هي ${heaviest.stationCode} (${heaviest.internalSetupSec}ث): اضبط دخول آخر قطعة عند الدقيقة ${recommendedLastUnitMinute} ليتم تبديلها وقت البريك.`]
      : []),
    ...(crewDelta < 0
      ? [`تقليص العمالة (${fromOps} ← ${toOps}): أخرج ${Math.abs(crewDelta)} عامل تدريجياً فور مرور الموجة بمحطات الانكماش للعمل في الـ Offline Feeder.`]
      : crewDelta > 0
        ? [`زيادة العمالة (${fromOps} ← ${toOps}): أدخل ${crewDelta} عامل إضافي تدريجياً خلف الموجة في جيوب التوسّع بدون تجميدهم قبل البدء.`]
        : ['عدد العمالة ثابت في الموديلين — لا يوجد تنقّل للعمال خارج محطاتهم.']),
  ];

  return {
    totalStations: n,
    commonCoreCount: zones.filter((z) => z.zone === 'common_core').length,
    flexAccordionCount: zones.filter((z) => z.zone === 'flex_accordion').length,
    smedSwapCount: smedZones.length,
    crewDelta,
    heaviestSmedStationCode: heaviest?.stationCode ?? null,
    heaviestSmedPosition: heaviest?.position ?? null,
    recommendedLastUnitMinute,
    lossBaseSeconds: lossBase,
    lossBasis,
    zones,
    scenarios,
    waveTimeline,
    smedChecklist,
  };
}
