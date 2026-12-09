/**
 * The workbook a supervisor sends up the chain: who stands where, the yamazumi behind it, and
 * what the line costs. Every number comes from the same calculation the screens show, and a
 * value nobody recorded is an empty cell, never a zero.
 */
import type { FlowProject, LineCalculations } from '../types/flowlab.ts';
import { computeLineCost } from '../../shared/money-math.mjs';
import type { CellValue, WorkbookSheet } from './xlsx.ts';

type Locale = 'ar' | 'en';

const LABELS: Record<Locale, Record<string, string>> = {
  ar: {
    assignment: 'التوزيع',
    yamazumi: 'اليوامازومي',
    cost: 'التكلفة',
    station: 'المحطة',
    stationCode: 'كود المحطة',
    operators: 'العمال',
    task: 'المهمة',
    taskCode: 'كود المهمة',
    seconds: 'الزمن (ث)',
    category: 'النوع',
    stationTime: 'وقت المحطة (ث)',
    utilization: 'الاستغلال %',
    idle: 'الركود (ث)',
    bottleneck: 'عنق الزجاجة',
    manual: 'عمل يدوي (ث)',
    machine: 'عمل ماكينة (ث)',
    va: 'قيمة مضافة (ث)',
    nvar: 'مطلوب غير مضيف (ث)',
    nva: 'فاقد (ث)',
    takt: 'التاكت (ث)',
    item: 'البند',
    value: 'القيمة',
    labourRate: 'سعر ساعة العمل',
    paidHours: 'ساعات العمل المدفوعة في الفترة',
    labourCostPeriod: 'تكلفة العمالة في الفترة',
    unitsCosted: 'وحدات محسوبة للتكلفة',
    labourPerUnit: 'تكلفة العمل للوحدة',
    overheadPerUnit: 'المصاريف غير المباشرة للوحدة',
    materialPerUnit: 'الخامة للوحدة',
    totalPerUnit: 'التكلفة الكلية للوحدة',
    sellingPrice: 'سعر بيع القطعة',
    marginPerUnit: 'هامش القطعة',
    monthlyLabour: 'تكلفة العمالة الشهرية',
    costPerLineMinute: 'تكلفة دقيقة الخط',
    currency: 'العملة',
    shortfall: 'نقص السعة في الفترة (وحدة)',
    status: 'حالة الموازنة',
    project: 'المشروع',
    partNumber: 'رقم القطعة',
    yes: 'نعم',
    no: 'لا',
    unassigned: 'مش موزّع',
  },
  en: {
    assignment: 'Assignment',
    yamazumi: 'Yamazumi',
    cost: 'Cost',
    station: 'Station',
    stationCode: 'Station code',
    operators: 'Operators',
    task: 'Operation',
    taskCode: 'Operation code',
    seconds: 'Seconds',
    category: 'Type',
    stationTime: 'Station time (s)',
    utilization: 'Utilization %',
    idle: 'Idle (s)',
    bottleneck: 'Bottleneck',
    manual: 'Manual (s)',
    machine: 'Machine (s)',
    va: 'Value added (s)',
    nvar: 'Required non-value (s)',
    nva: 'Waste (s)',
    takt: 'Takt (s)',
    item: 'Item',
    value: 'Value',
    labourRate: 'Labour rate per hour',
    paidHours: 'Paid hours in the period',
    labourCostPeriod: 'Labour cost in the period',
    unitsCosted: 'Units costed',
    labourPerUnit: 'Labour per unit',
    overheadPerUnit: 'Overhead per unit',
    materialPerUnit: 'Material per unit',
    totalPerUnit: 'Total cost per unit',
    sellingPrice: 'Selling price per piece',
    marginPerUnit: 'Margin per piece',
    monthlyLabour: 'Monthly labour cost',
    costPerLineMinute: 'Cost per line minute',
    currency: 'Currency',
    shortfall: 'Capacity shortfall (units)',
    status: 'Balance status',
    project: 'Project',
    partNumber: 'Part number',
    yes: 'Yes',
    no: 'No',
    unassigned: 'Not assigned',
  },
};

/** A number Excel can sum, or an empty cell when nobody recorded one. */
const cell = (value: number | null | undefined): CellValue =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 100) / 100 : null;

export function packageSheets(project: FlowProject, metrics: LineCalculations, locale: Locale = 'ar'): WorkbookSheet[] {
  const l = LABELS[locale] ?? LABELS.ar;
  const costing = project.costing;

  const assignment: CellValue[][] = [[l.station, l.stationCode, l.operators, l.task, l.taskCode, l.seconds, l.category, l.stationTime, l.utilization, l.idle, l.bottleneck]];
  for (const calculation of metrics.stationCalculations) {
    const tasks = calculation.tasks.length ? calculation.tasks : [];
    if (!tasks.length) {
      assignment.push([calculation.station.name, calculation.station.code, cell(calculation.stationOperators), l.unassigned, null, null, null,
        cell(calculation.stationCycleTime), cell(calculation.utilizationPercent), cell(calculation.idleTimeSeconds), calculation.isBottleneck ? l.yes : null]);
      continue;
    }
    tasks.forEach((task, index) => {
      const first = index === 0;
      assignment.push([
        first ? calculation.station.name : null,
        first ? calculation.station.code : null,
        first ? cell(calculation.stationOperators) : null,
        task.name,
        task.code,
        cell(task.duration),
        task.category,
        first ? cell(calculation.stationCycleTime) : null,
        first ? cell(calculation.utilizationPercent) : null,
        first ? cell(calculation.idleTimeSeconds) : null,
        first && calculation.isBottleneck ? l.yes : null,
      ]);
    });
  }
  for (const task of metrics.unassignedTasks) {
    assignment.push([null, null, null, task.name, task.code, cell(task.duration), task.category, null, null, null, l.unassigned]);
  }

  const yamazumi: CellValue[][] = [[l.station, l.stationCode, l.operators, l.manual, l.machine, l.va, l.nvar, l.nva, l.stationTime, l.takt, l.utilization]];
  for (const calculation of metrics.stationCalculations) {
    yamazumi.push([
      calculation.station.name,
      calculation.station.code,
      cell(calculation.stationOperators),
      cell(calculation.manualWorkContent),
      cell(calculation.machineWorkContent),
      cell(calculation.vaTime),
      cell(calculation.nvarTime),
      cell(calculation.nvaTime),
      cell(calculation.stationCycleTime),
      cell(metrics.taktTimeSeconds),
      cell(calculation.utilizationPercent),
    ]);
  }

  const money = computeLineCost({ costing: costing ?? {}, metrics, params: project.operatingParams });
  const price = costing?.pricePerUnit !== undefined && costing.pricePerUnit > 0 ? costing.pricePerUnit : null;
  const cost: CellValue[][] = [
    [l.item, l.value],
    [l.project, project.name],
    [l.partNumber, project.partNumber || null],
    [l.status, metrics.assessment.status],
    [l.operators, cell(metrics.actualOperatorsCount)],
    [l.takt, cell(metrics.taktTimeSeconds)],
    [l.bottleneck, cell(metrics.bottleneckCycleTime)],
    [l.labourRate, cell(money.operators ? costing?.labourRatePerHour : null)],
    [l.paidHours, cell(money.paidHoursPerPeriod)],
    [l.labourCostPeriod, cell(money.labourCostPerPeriod)],
    [l.unitsCosted, cell(money.unitsForCosting)],
    [l.shortfall, cell(money.capacityShortfallUnits)],
    [l.labourPerUnit, cell(money.labourCostPerUnit)],
    [l.overheadPerUnit, cell(money.overheadPerUnit)],
    [l.materialPerUnit, cell(money.materialPerUnit)],
    [l.totalPerUnit, cell(money.totalCostPerUnit)],
    [l.sellingPrice, cell(price)],
    [l.marginPerUnit, price !== null && money.totalCostPerUnit !== null ? cell(price - money.totalCostPerUnit) : null],
    [l.monthlyLabour, cell(money.monthlyLabourCost)],
    [l.costPerLineMinute, cell(money.costPerLineMinute)],
    [l.currency, costing?.currency ?? 'EGP'],
  ];

  return [
    { name: l.assignment, rows: assignment },
    { name: l.yamazumi, rows: yamazumi },
    { name: l.cost, rows: cost },
  ];
}

/** The file name a supervisor can find again: the line, then the package. */
export function packageFileName(project: FlowProject): string {
  const base = (project.name || 'line').replace(/[\\/:*?"<>|\s]+/g, '_');
  return `${base}_package.xlsx`;
}
