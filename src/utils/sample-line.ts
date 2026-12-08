/** A realistic Egyptian assembly line, used as the starting point and in the demo. */
import type { FlowProject } from '../types/flowlab.ts';

export function egyptianSampleProject(name = 'خط تجميع المروحة'): FlowProject {
  const now = new Date().toISOString();
  return {
    id: `sample-${now}`,
    name,
    partNumber: 'FAN-400',
    plantLocation: 'المصنع - خط 1',
    lastModified: now,
    operatingParams: {
      demandUnitsPerPeriod: 300,
      demandPeriodDays: 1,
      shiftsPerDay: 1,
      hoursPerShift: 8,
      plannedDowntimeMinutesPerShift: 40,
      oeeTargetPercent: 85,
      targetBufferPercent: 5,
    },
    skillLevels: [
      { id: 'beginner', name: 'مبتدئ', factor: 1.3 },
      { id: 'intermediate', name: 'متوسط', factor: 1 },
      { id: 'expert', name: 'خبير', factor: 0.85 },
    ],
    stations: [
      { id: 'st-1', code: 'ST-01', name: 'قص الخام', operatorCount: 1, labourMode: 'fixed' },
      { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 2, labourMode: 'fixed' },
      { id: 'st-3', code: 'ST-03', name: 'تجميع', operatorCount: 2, labourMode: 'fixed' },
      { id: 'st-4', code: 'ST-04', name: 'اختبار', operatorCount: 1, labourMode: 'fixed' },
      { id: 'st-5', code: 'ST-05', name: 'تغليف', operatorCount: 1, labourMode: 'fixed' },
    ],
    tasks: [
      { id: 't-1', code: 'OP-010', name: 'قص الصاج', duration: 42, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
      { id: 't-2', code: 'OP-020', name: 'تشطيب الحرف', duration: 18, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-1', ergonomics: 'low' },
      { id: 't-3', code: 'OP-030', name: 'لحام النقاط', duration: 65, category: 'VA', predecessors: ['t-2'], assignedStationId: 'st-2', ergonomics: 'high' },
      { id: 't-4', code: 'OP-040', name: 'لحام كامل', duration: 55, category: 'VA', predecessors: ['t-3'], assignedStationId: 'st-2', ergonomics: 'high' },
      { id: 't-5', code: 'OP-050', name: 'فحص اللحام', duration: 20, category: 'NVAR', predecessors: ['t-4'], assignedStationId: 'st-2', ergonomics: 'low' },
      { id: 't-6', code: 'OP-060', name: 'تجميع القطع', duration: 48, category: 'VA', predecessors: ['t-5'], assignedStationId: 'st-3', ergonomics: 'moderate' },
      { id: 't-7', code: 'OP-070', name: 'ربط المسامير', duration: 35, category: 'VA', predecessors: ['t-6'], assignedStationId: 'st-3', ergonomics: 'moderate' },
      { id: 't-8', code: 'OP-080', name: 'اختبار التشغيل', duration: 40, category: 'NVAR', predecessors: ['t-7'], assignedStationId: 'st-4', ergonomics: 'low' },
      { id: 't-9', code: 'OP-090', name: 'لصق الاستيكر', duration: 12, category: 'NVAR', predecessors: ['t-8'], assignedStationId: 'st-5', ergonomics: 'low' },
      { id: 't-10', code: 'OP-100', name: 'تعبئة الكرتونة', duration: 25, category: 'VA', predecessors: ['t-9'], assignedStationId: 'st-5', ergonomics: 'moderate' },
    ],
    workers: [
      { id: 'w-1', name: 'محمد علي', stationLevels: { 'st-1': 'expert', 'st-2': 'intermediate' } },
      { id: 'w-2', name: 'حسن سيد', stationLevels: { 'st-2': 'intermediate' } },
      { id: 'w-3', name: 'منى فتحي', stationLevels: { 'st-2': 'expert' } },
      { id: 'w-4', name: 'كريم عبد الله', stationLevels: { 'st-3': 'intermediate' } },
      { id: 'w-5', name: 'سارة إبراهيم', stationLevels: { 'st-3': 'expert', 'st-4': 'intermediate' } },
      { id: 'w-6', name: 'عمر مصطفى', stationLevels: { 'st-4': 'intermediate', 'st-5': 'expert' } },
      { id: 'w-7', name: 'نادية حسن', stationLevels: { 'st-5': 'intermediate' } },
      { id: 'w-8', name: 'طارق سمير', stationLevels: { 'st-1': 'intermediate', 'st-2': 'intermediate' } },
    ],
    stationWorkers: {
      'st-1': ['w-1'],
      'st-2': ['w-2', 'w-3'],
      'st-3': ['w-4', 'w-5'],
      'st-4': ['w-6'],
      'st-5': ['w-7'],
    },
    costing: {
      labourRatePerHour: 55,
      overheadPercent: 12,
      materialPerUnit: 0,
      paidHoursPerShift: 8,
      shiftsPerDay: 1,
      workingDaysPerMonth: 26,
      currency: 'EGP',
    },
    scenarios: [],
  };
}
