/**
 * Sector templates: a starting line for each industry a factory in the region actually runs.
 *
 * A template is only a seed. It builds an ordinary project, so every station name, time,
 * category and operator count stays editable in the studio after it loads, and nothing
 * about the template stays locked.
 *
 * The demand on each template is derived from its own bottleneck: the line's rate is what
 * its slowest station can hold, with 15% headroom, rounded down to ten. No number here is a
 * placeholder, and none of them claims a customer's real output.
 */
import type { ErgonomicRating, FlowProject, TaskCategory } from '../types/flowlab.ts';
import { withDefaults } from './project-defaults.ts';

export interface SectorTaskSpec {
  name: string;
  seconds: number;
  category: TaskCategory;
  ergonomics?: ErgonomicRating;
}

export interface SectorStationSpec {
  name: string;
  operators?: number;
  tasks: SectorTaskSpec[];
}

export interface SectorSpec {
  id: string;
  nameAr: string;
  nameEn: string;
  /** The line the template builds, in Arabic, as the plant would write it on the board. */
  product: string;
  partNumber: string;
  plantLocation: string;
  labourRatePerHour: number;
  materialPerUnit: number;
  pricePerUnit: number;
  hoursPerShift?: number;
  shiftsPerDay?: number;
  plannedDowntimeMinutesPerShift?: number;
  stations: SectorStationSpec[];
}

/** Seconds in one shift that the line can actually run. */
function availableSeconds(spec: SectorSpec): number {
  const shifts = spec.shiftsPerDay ?? 1;
  const hours = spec.hoursPerShift ?? 8;
  const downtime = spec.plannedDowntimeMinutesPerShift ?? 40;
  return shifts * (hours * 3600 - downtime * 60);
}

/** The slowest station's cycle: its work divided by the people standing on it. */
export function bottleneckOf(spec: SectorSpec): number {
  return spec.stations.reduce((worst, station) => {
    const work = station.tasks.reduce((sum, task) => sum + task.seconds, 0);
    const cycle = work / Math.max(1, station.operators ?? 1);
    return Math.max(worst, cycle);
  }, 0);
}

/** How many pieces a day the template's own bottleneck can hold, rounded down to ten. */
export function demandOf(spec: SectorSpec): number {
  const bottleneck = bottleneckOf(spec);
  if (!(bottleneck > 0)) return 10;
  const units = Math.floor(availableSeconds(spec) / (bottleneck * 1.15) / 10) * 10;
  return Math.max(10, units);
}

export function buildSectorProject(spec: SectorSpec, options: { name?: string; id?: string; now?: string } = {}): FlowProject {
  const now = options.now ?? new Date().toISOString();
  const stations = spec.stations.map((station, index) => ({
    id: `st-${index + 1}`,
    code: `ST-${String(index + 1).padStart(2, '0')}`,
    name: station.name,
    operatorCount: station.operators ?? 1,
    labourMode: 'fixed' as const,
  }));

  const tasks: FlowProject['tasks'] = [];
  spec.stations.forEach((station, stationIndex) => {
    station.tasks.forEach((task) => {
      const id = `t-${tasks.length + 1}`;
      const previous = tasks.length ? tasks[tasks.length - 1].id : null;
      tasks.push({
        id,
        code: `OP-${String((tasks.length + 1) * 10).padStart(3, '0')}`,
        name: task.name,
        duration: task.seconds,
        category: task.category,
        predecessors: previous ? [previous] : [],
        assignedStationId: stations[stationIndex].id,
        ergonomics: task.ergonomics ?? 'moderate',
      });
    });
  });

  const hoursPerShift = spec.hoursPerShift ?? 8;
  const shiftsPerDay = spec.shiftsPerDay ?? 1;

  return withDefaults({
    id: options.id ?? `proj-${spec.id}-${now}`,
    name: options.name ?? spec.product,
    partNumber: spec.partNumber,
    plantLocation: spec.plantLocation,
    lastModified: now,
    operatingParams: {
      demandUnitsPerPeriod: demandOf(spec),
      demandPeriodDays: 1,
      shiftsPerDay,
      hoursPerShift,
      plannedDowntimeMinutesPerShift: spec.plannedDowntimeMinutesPerShift ?? 40,
      oeeTargetPercent: 85,
      targetBufferPercent: 5,
    },
    stations,
    tasks,
    scenarios: [],
    models: [],
    // No people are invented for a customer's factory: the labour screens fill as they enter
    // their own team, and until then they say the levels are not recorded.
    workers: [],
    stationWorkers: {},
    costing: {
      labourRatePerHour: spec.labourRatePerHour,
      pricePerUnit: spec.pricePerUnit,
      overheadPercent: 12,
      materialPerUnit: spec.materialPerUnit,
      paidHoursPerShift: hoursPerShift,
      shiftsPerDay,
      workingDaysPerMonth: 26,
      currency: 'EGP',
    },
  });
}

/** The blank starting point: one station, one task, every number the user's to set. */
export const GENERAL_TEMPLATE_ID = 'general';

export const SECTOR_SPECS: SectorSpec[] = [
  {
    id: 'home-appliances',
    nameAr: 'أجهزة منزلية',
    nameEn: 'Home appliances',
    product: 'خط تجميع سخان كهربائي',
    partNumber: 'WH-80',
    plantLocation: 'المصنع - خط 1',
    labourRatePerHour: 55,
    materialPerUnit: 1450,
    pricePerUnit: 2600,
    stations: [
      { name: 'قص وتشكيل الصاج', tasks: [
        { name: 'قص الصاج', seconds: 38, category: 'VA' },
        { name: 'ثقب وبرمة', seconds: 26, category: 'VA' },
        { name: 'تشطيب الحرف', seconds: 18, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'لحام الجسم', tasks: [
        { name: 'لحام نقاط الجسم', seconds: 55, category: 'VA', ergonomics: 'high' },
        { name: 'لحام القاعدة', seconds: 40, category: 'VA', ergonomics: 'high' },
      ] },
      { name: 'العزل والاختبار المائي', tasks: [
        { name: 'تركيب العزل الحراري', seconds: 44, category: 'VA' },
        { name: 'اختبار التسريب', seconds: 35, category: 'NVAR' },
      ] },
      { name: 'تركيب المكونات الكهربائية', tasks: [
        { name: 'تركيب السخان', seconds: 48, category: 'VA' },
        { name: 'توصيل الأسلاك', seconds: 36, category: 'VA' },
        { name: 'ربط الترموستات', seconds: 22, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'التجميع النهائي', tasks: [
        { name: 'تركيب الغطاء', seconds: 30, category: 'VA' },
        { name: 'تركيب الصمام', seconds: 20, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'الاختبار والتغليف', tasks: [
        { name: 'اختبار التشغيل', seconds: 40, category: 'NVAR' },
        { name: 'لصق الملصق', seconds: 12, category: 'NVAR', ergonomics: 'low' },
        { name: 'تعبئة الكرتونة', seconds: 28, category: 'VA' },
      ] },
    ],
  },
  {
    id: 'garments',
    nameAr: 'ملابس جاهزة',
    nameEn: 'Garments',
    product: 'خط حياكة قميص رجالي',
    partNumber: 'SHIRT-M',
    plantLocation: 'المصنع - خط الحياكة',
    labourRatePerHour: 38,
    materialPerUnit: 165,
    pricePerUnit: 420,
    stations: [
      { name: 'القص', tasks: [
        { name: 'فرد القماش', seconds: 30, category: 'VA' },
        { name: 'وضع الباترون', seconds: 25, category: 'NVAR' },
        { name: 'قص الأجزاء', seconds: 55, category: 'VA' },
      ] },
      { name: 'الحياكة الأولى', tasks: [
        { name: 'حياكة الكتف', seconds: 45, category: 'VA' },
        { name: 'حياكة الأكمام', seconds: 52, category: 'VA' },
      ] },
      { name: 'الحياكة الثانية', tasks: [
        { name: 'حياكة الجانبين', seconds: 48, category: 'VA' },
        { name: 'تركيب الياقة', seconds: 50, category: 'VA' },
      ] },
      { name: 'التشطيب', tasks: [
        { name: 'قص الخيوط', seconds: 28, category: 'NVA', ergonomics: 'low' },
        { name: 'تركيب الأزرار', seconds: 34, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'الكي والفحص', tasks: [
        { name: 'كي القميص', seconds: 40, category: 'VA' },
        { name: 'فحص الجودة', seconds: 25, category: 'NVAR', ergonomics: 'low' },
      ] },
      { name: 'التغليف', tasks: [
        { name: 'التطبيق والتغليف', seconds: 22, category: 'VA', ergonomics: 'low' },
        { name: 'تعبئة الكرتونة', seconds: 18, category: 'VA', ergonomics: 'low' },
      ] },
    ],
  },
  {
    id: 'textiles',
    nameAr: 'غزل ونسيج',
    nameEn: 'Textiles',
    product: 'خط إنتاج قماش قطني',
    partNumber: 'FAB-C30',
    plantLocation: 'المصنع - صالة النسيج',
    labourRatePerHour: 42,
    materialPerUnit: 22,
    pricePerUnit: 58,
    stations: [
      { name: 'التسدية', tasks: [
        { name: 'تحضير الخيوط', seconds: 60, category: 'VA' },
        { name: 'تسدية الماكينة', seconds: 75, category: 'VA' },
      ] },
      { name: 'النسيج', tasks: [
        { name: 'تشغيل النول', seconds: 85, category: 'VA', ergonomics: 'high' },
        { name: 'مراقبة النسيج', seconds: 40, category: 'NVAR' },
      ] },
      { name: 'الصباغة', tasks: [
        { name: 'تحميل الحوض', seconds: 50, category: 'VA', ergonomics: 'high' },
        { name: 'الصباغة والتثبيت', seconds: 70, category: 'VA', ergonomics: 'high' },
      ] },
      { name: 'التجفيف والتجهيز', tasks: [
        { name: 'التجفيف', seconds: 45, category: 'VA' },
        { name: 'التجهيز والشد', seconds: 35, category: 'VA' },
      ] },
      { name: 'الفحص واللف', tasks: [
        { name: 'فحص العيوب', seconds: 40, category: 'NVAR', ergonomics: 'low' },
        { name: 'لف الرول', seconds: 25, category: 'VA' },
        { name: 'تغليف الرول', seconds: 20, category: 'VA', ergonomics: 'low' },
      ] },
    ],
  },
  {
    id: 'footwear',
    nameAr: 'أحذية',
    nameEn: 'Footwear',
    product: 'خط تجميع حذاء رياضي',
    partNumber: 'SHOE-42',
    plantLocation: 'المصنع - خط التجميع',
    labourRatePerHour: 40,
    materialPerUnit: 210,
    pricePerUnit: 520,
    stations: [
      { name: 'القص', tasks: [
        { name: 'قص الجلد العلوي', seconds: 45, category: 'VA' },
        { name: 'قص النعل', seconds: 38, category: 'VA' },
      ] },
      { name: 'الخياطة', tasks: [
        { name: 'خياطة الأجزاء العلوية', seconds: 60, category: 'VA' },
        { name: 'تركيب الحليات', seconds: 30, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'التجميع', tasks: [
        { name: 'تجميع العلوي بالنعل', seconds: 55, category: 'VA' },
        { name: 'الكبس الحراري', seconds: 40, category: 'VA', ergonomics: 'high' },
      ] },
      { name: 'التشطيب', tasks: [
        { name: 'تنظيف اللاصق', seconds: 25, category: 'NVA', ergonomics: 'low' },
        { name: 'التلميع', seconds: 30, category: 'VA' },
      ] },
      { name: 'التغليف', tasks: [
        { name: 'تركيب الجورب', seconds: 15, category: 'VA', ergonomics: 'low' },
        { name: 'التغليف', seconds: 20, category: 'VA', ergonomics: 'low' },
        { name: 'تعبئة الكرتونة', seconds: 18, category: 'VA', ergonomics: 'low' },
      ] },
    ],
  },
  {
    id: 'electronics-assembly',
    nameAr: 'تجميع إلكترونيات',
    nameEn: 'Electronics assembly',
    product: 'خط تجميع لوحة تحكم إلكترونية',
    partNumber: 'PCB-CTRL',
    plantLocation: 'المصنع - غرفة النظيفة',
    labourRatePerHour: 60,
    materialPerUnit: 380,
    pricePerUnit: 890,
    stations: [
      { name: 'تحضير اللوحة', tasks: [
        { name: 'فحص اللوحة الفارغة', seconds: 25, category: 'NVAR', ergonomics: 'low' },
        { name: 'تركيب المكونات الصغيرة', seconds: 55, category: 'VA', ergonomics: 'high' },
      ] },
      { name: 'اللحام', tasks: [
        { name: 'اللحام اليدوي', seconds: 60, category: 'VA', ergonomics: 'high' },
        { name: 'لحام الأسلاك', seconds: 35, category: 'VA' },
      ] },
      { name: 'التجميع', tasks: [
        { name: 'تركيب الغلاف', seconds: 40, category: 'VA' },
        { name: 'ربط الكابلات', seconds: 30, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'الاختبار', tasks: [
        { name: 'اختبار الوظائف', seconds: 50, category: 'NVAR' },
        { name: 'اختبار الجهد', seconds: 25, category: 'NVAR', ergonomics: 'low' },
      ] },
      { name: 'التغليف', tasks: [
        { name: 'لصق الباركود', seconds: 12, category: 'NVAR', ergonomics: 'low' },
        { name: 'التغليف', seconds: 22, category: 'VA', ergonomics: 'low' },
      ] },
    ],
  },
  {
    id: 'food-beverage',
    nameAr: 'أغذية ومشروبات',
    nameEn: 'Food and beverage',
    product: 'خط تعبئة عصير',
    partNumber: 'JUI-1L',
    plantLocation: 'المصنع - خط التعبئة',
    labourRatePerHour: 35,
    materialPerUnit: 9,
    pricePerUnit: 24,
    stations: [
      { name: 'تجهيز الخامات', tasks: [
        { name: 'غسل الفاكهة', seconds: 35, category: 'VA' },
        { name: 'العصر', seconds: 55, category: 'VA', ergonomics: 'high' },
      ] },
      { name: 'الخلط', tasks: [
        { name: 'الخلط والتقليب', seconds: 60, category: 'VA' },
        { name: 'إضافة السكر', seconds: 25, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'البسترة', tasks: [
        { name: 'التسخين', seconds: 70, category: 'VA', ergonomics: 'high' },
        { name: 'التبريد', seconds: 40, category: 'VA' },
      ] },
      { name: 'التعبئة', tasks: [
        { name: 'التعبئة', seconds: 45, category: 'VA' },
        { name: 'الغلق', seconds: 30, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'الملصقات والتغليف', tasks: [
        { name: 'لصق الملصق', seconds: 20, category: 'NVAR', ergonomics: 'low' },
        { name: 'التغليف والكرتونة', seconds: 35, category: 'VA' },
      ] },
    ],
  },
  {
    id: 'packaging',
    nameAr: 'تعبئة وتغليف',
    nameEn: 'Packaging',
    product: 'خط إنتاج كراتين تعبئة',
    partNumber: 'BOX-40',
    plantLocation: 'المصنع - صالة الكرتون',
    labourRatePerHour: 40,
    materialPerUnit: 4,
    pricePerUnit: 12,
    stations: [
      { name: 'الطباعة', tasks: [
        { name: 'تحميل الورق', seconds: 30, category: 'VA' },
        { name: 'الطباعة', seconds: 65, category: 'VA' },
      ] },
      { name: 'القص والتشكيل', tasks: [
        { name: 'القص', seconds: 55, category: 'VA', ergonomics: 'high' },
        { name: 'التجعيد', seconds: 35, category: 'VA' },
      ] },
      { name: 'اللصق', tasks: [
        { name: 'وضع اللاصق', seconds: 40, category: 'VA' },
        { name: 'التجميع', seconds: 30, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'الفحص والتغليف', tasks: [
        { name: 'فحص الجودة', seconds: 25, category: 'NVAR', ergonomics: 'low' },
        { name: 'ربط الحزمة', seconds: 20, category: 'VA', ergonomics: 'low' },
        { name: 'التحميل', seconds: 28, category: 'VA', ergonomics: 'high' },
      ] },
    ],
  },
  {
    id: 'pharma',
    nameAr: 'أدوية',
    nameEn: 'Pharma',
    product: 'خط تعبئة شراب دوائي',
    partNumber: 'SYR-120',
    plantLocation: 'المصنع - خط معتمد GMP',
    labourRatePerHour: 65,
    materialPerUnit: 14,
    pricePerUnit: 45,
    stations: [
      { name: 'التحضير', tasks: [
        { name: 'وزن المواد', seconds: 45, category: 'VA' },
        { name: 'الخلط', seconds: 65, category: 'VA' },
      ] },
      { name: 'التعبئة', tasks: [
        { name: 'تعبئة الزجاجات', seconds: 55, category: 'VA' },
        { name: 'تركيب الغطاء', seconds: 30, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'التغليف الأولي', tasks: [
        { name: 'لصق الملصق', seconds: 25, category: 'NVAR', ergonomics: 'low' },
        { name: 'التغليف بالكرتونة', seconds: 35, category: 'VA' },
      ] },
      { name: 'الفحص', tasks: [
        { name: 'فحص الوزن', seconds: 30, category: 'NVAR', ergonomics: 'low' },
        { name: 'فحص العينات', seconds: 35, category: 'NVAR', ergonomics: 'low' },
      ] },
      { name: 'التغليف النهائي', tasks: [
        { name: 'الشرنك', seconds: 25, category: 'VA', ergonomics: 'low' },
        { name: 'الكرتونة الكبيرة', seconds: 30, category: 'VA' },
      ] },
    ],
  },
  {
    id: 'plastics',
    nameAr: 'بلاستيك',
    nameEn: 'Plastics',
    product: 'خط حقن قطع بلاستيك',
    partNumber: 'PLT-CASE',
    plantLocation: 'المصنع - صالة الحقن',
    labourRatePerHour: 45,
    materialPerUnit: 6,
    pricePerUnit: 17,
    stations: [
      { name: 'التجفيف', tasks: [
        { name: 'تجفيف الخام', seconds: 50, category: 'VA' },
        { name: 'تجهيز الماكينة', seconds: 35, category: 'NVAR' },
      ] },
      { name: 'الحقن', tasks: [
        { name: 'تشغيل ماكينة الحقن', seconds: 75, category: 'VA', ergonomics: 'high' },
      ] },
      { name: 'إزالة الشطبة', tasks: [
        { name: 'إزالة الشطبة', seconds: 45, category: 'VA' },
        { name: 'التنظيف', seconds: 20, category: 'NVA', ergonomics: 'low' },
      ] },
      { name: 'الفحص', tasks: [
        { name: 'فحص الأبعاد', seconds: 35, category: 'NVAR', ergonomics: 'low' },
      ] },
      { name: 'التغليف', tasks: [
        { name: 'العد والتغليف', seconds: 28, category: 'VA', ergonomics: 'low' },
        { name: 'الكرتونة', seconds: 22, category: 'VA', ergonomics: 'low' },
      ] },
    ],
  },
  {
    id: 'metal-fabrication',
    nameAr: 'تشغيل معادن',
    nameEn: 'Metal fabrication',
    product: 'خط تصنيع رفوف معدنية',
    partNumber: 'SHELF-90',
    plantLocation: 'المصنع - ورشة المعادن',
    labourRatePerHour: 50,
    materialPerUnit: 320,
    pricePerUnit: 780,
    stations: [
      { name: 'القص', tasks: [
        { name: 'قص الصاج', seconds: 55, category: 'VA', ergonomics: 'high' },
        { name: 'الثقب', seconds: 35, category: 'VA', ergonomics: 'high' },
      ] },
      { name: 'التشكيل واللحام', tasks: [
        { name: 'الثني', seconds: 60, category: 'VA', ergonomics: 'high' },
        { name: 'اللحام', seconds: 65, category: 'VA', ergonomics: 'high' },
      ] },
      { name: 'التجهيز', tasks: [
        { name: 'التجليخ', seconds: 45, category: 'VA', ergonomics: 'high' },
        { name: 'التنظيف من الزيوت', seconds: 25, category: 'NVA', ergonomics: 'low' },
      ] },
      { name: 'الدهان', tasks: [
        { name: 'تحضير الدهان', seconds: 30, category: 'NVAR' },
        { name: 'الدهان', seconds: 55, category: 'VA', ergonomics: 'high' },
        { name: 'التجفيف', seconds: 40, category: 'VA' },
      ] },
      { name: 'التجميع والتغليف', tasks: [
        { name: 'التجميع', seconds: 45, category: 'VA' },
        { name: 'التغليف', seconds: 30, category: 'VA', ergonomics: 'low' },
      ] },
    ],
  },
  {
    id: 'furniture',
    nameAr: 'أثاث',
    nameEn: 'Furniture',
    product: 'خط تصنيع دولاب خشبي',
    partNumber: 'WARD-3D',
    plantLocation: 'المصنع - ورشة الأثاث',
    labourRatePerHour: 45,
    materialPerUnit: 3100,
    pricePerUnit: 6200,
    stations: [
      { name: 'القص', tasks: [
        { name: 'استلام الألواح من المخزن', seconds: 20, category: 'NVA', ergonomics: 'high' },
        { name: 'قص الألواح', seconds: 55, category: 'VA', ergonomics: 'high' },
        { name: 'قص الضلف', seconds: 35, category: 'VA' },
      ] },
      { name: 'التجميل', tasks: [
        { name: 'لصق الشريط', seconds: 40, category: 'VA' },
        { name: 'السنفرة', seconds: 45, category: 'VA', ergonomics: 'high' },
      ] },
      { name: 'التجميع', tasks: [
        { name: 'تجميع الجسم', seconds: 65, category: 'VA', ergonomics: 'high' },
        { name: 'تركيب المفصلات', seconds: 40, category: 'VA' },
      ] },
      { name: 'التشطيب', tasks: [
        { name: 'الدهان', seconds: 60, category: 'VA', ergonomics: 'high' },
        { name: 'التجفيف', seconds: 35, category: 'VA' },
      ] },
      { name: 'التغليف', tasks: [
        { name: 'التغليف', seconds: 35, category: 'VA', ergonomics: 'low' },
        { name: 'الكرتونة', seconds: 25, category: 'VA', ergonomics: 'low' },
      ] },
    ],
  },
  {
    id: 'building-materials',
    nameAr: 'مواد بناء',
    nameEn: 'Building materials',
    product: 'خط إنتاج بلاط سيراميك',
    partNumber: 'TILE-60',
    plantLocation: 'المصنع - خط الحرق',
    labourRatePerHour: 48,
    materialPerUnit: 18,
    pricePerUnit: 55,
    stations: [
      { name: 'تحضير الطين', tasks: [
        { name: 'الخلط', seconds: 60, category: 'VA' },
        { name: 'التكرير', seconds: 40, category: 'VA' },
      ] },
      { name: 'التشكيل', tasks: [
        { name: 'الكبس', seconds: 70, category: 'VA', ergonomics: 'high' },
        { name: 'القص', seconds: 35, category: 'VA' },
      ] },
      { name: 'التجفيف', tasks: [
        { name: 'التحميل على العربات', seconds: 30, category: 'VA', ergonomics: 'high' },
        { name: 'التجفيف', seconds: 75, category: 'VA' },
      ] },
      { name: 'الحرق', tasks: [
        { name: 'الفرن', seconds: 80, category: 'VA', ergonomics: 'high' },
      ] },
      { name: 'الفرز والتغليف', tasks: [
        { name: 'الفرز', seconds: 35, category: 'NVAR', ergonomics: 'low' },
        { name: 'التغليف', seconds: 30, category: 'VA', ergonomics: 'low' },
        { name: 'التحميل', seconds: 25, category: 'VA', ergonomics: 'high' },
      ] },
    ],
  },
  {
    id: 'printing',
    nameAr: 'طباعة',
    nameEn: 'Printing',
    product: 'خط طباعة أوفست',
    partNumber: 'PRT-A4',
    plantLocation: 'المطبعة - خط الأوفست',
    labourRatePerHour: 55,
    materialPerUnit: 3,
    pricePerUnit: 9,
    stations: [
      { name: 'التجهيز', tasks: [
        { name: 'تجهيز الزنكات', seconds: 45, category: 'NVAR' },
        { name: 'تجهيز الورق', seconds: 30, category: 'VA' },
      ] },
      { name: 'الطباعة', tasks: [
        { name: 'الطباعة', seconds: 75, category: 'VA' },
        { name: 'مراجعة اللون', seconds: 25, category: 'NVAR', ergonomics: 'low' },
      ] },
      { name: 'القص والطي', tasks: [
        { name: 'القص', seconds: 40, category: 'VA' },
        { name: 'الطي', seconds: 45, category: 'VA' },
      ] },
      { name: 'التجليد', tasks: [
        { name: 'التجليد', seconds: 55, category: 'VA' },
        { name: 'التجميع', seconds: 30, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'التغليف', tasks: [
        { name: 'التغليف', seconds: 25, category: 'VA', ergonomics: 'low' },
        { name: 'الحزم', seconds: 20, category: 'VA', ergonomics: 'low' },
      ] },
    ],
  },
  {
    id: 'chemicals',
    nameAr: 'كيماويات',
    nameEn: 'Chemicals',
    product: 'خط إنتاج منظفات سائلة',
    partNumber: 'DET-1L',
    plantLocation: 'المصنع - خط الخلط',
    labourRatePerHour: 50,
    materialPerUnit: 11,
    pricePerUnit: 32,
    stations: [
      { name: 'الوزن والتحميل', tasks: [
        { name: 'وزن المواد', seconds: 40, category: 'VA' },
        { name: 'تحميل الخلاط', seconds: 35, category: 'VA', ergonomics: 'high' },
      ] },
      { name: 'الخلط', tasks: [
        { name: 'الخلط', seconds: 70, category: 'VA' },
        { name: 'ضبط اللزوجة', seconds: 30, category: 'NVAR' },
      ] },
      { name: 'التعبئة', tasks: [
        { name: 'التعبئة', seconds: 55, category: 'VA' },
        { name: 'الغلق', seconds: 28, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'الملصقات والفحص', tasks: [
        { name: 'لصق الملصق', seconds: 22, category: 'NVAR', ergonomics: 'low' },
        { name: 'الفحص', seconds: 20, category: 'NVAR', ergonomics: 'low' },
      ] },
      { name: 'التغليف', tasks: [
        { name: 'الشرنك', seconds: 28, category: 'VA', ergonomics: 'low' },
        { name: 'الكرتونة', seconds: 25, category: 'VA', ergonomics: 'low' },
      ] },
    ],
  },
  {
    id: 'automotive-parts',
    nameAr: 'مكونات سيارات',
    nameEn: 'Automotive components',
    product: 'خط تصنيع فلتر سيارة',
    partNumber: 'FLT-OIL',
    plantLocation: 'المصنع - خط المكونات',
    labourRatePerHour: 58,
    materialPerUnit: 95,
    pricePerUnit: 240,
    stations: [
      { name: 'القص والخرم', tasks: [
        { name: 'قص الصاج', seconds: 50, category: 'VA', ergonomics: 'high' },
        { name: 'الخرم', seconds: 30, category: 'VA' },
      ] },
      { name: 'اللحام', tasks: [
        { name: 'لحام الجسم', seconds: 65, category: 'VA', ergonomics: 'high' },
        { name: 'لحام الأنابيب', seconds: 40, category: 'VA', ergonomics: 'high' },
      ] },
      { name: 'التجميع', tasks: [
        { name: 'تركيب الحشو', seconds: 35, category: 'VA' },
        { name: 'تركيب الغطاء', seconds: 30, category: 'VA', ergonomics: 'low' },
      ] },
      { name: 'الاختبار', tasks: [
        { name: 'اختبار الضغط', seconds: 40, category: 'NVAR' },
        { name: 'فحص التسريب', seconds: 25, category: 'NVAR', ergonomics: 'low' },
      ] },
      { name: 'الدهان والتغليف', tasks: [
        { name: 'الدهان', seconds: 45, category: 'VA', ergonomics: 'high' },
        { name: 'التغليف', seconds: 30, category: 'VA', ergonomics: 'low' },
      ] },
    ],
  },
];

export interface SectorTemplate {
  id: string;
  nameAr: string;
  nameEn: string;
  /** The line it builds, for the picker's second line. */
  product: string;
  build: (options?: { name?: string; id?: string; now?: string }) => FlowProject;
}

export const sectorTemplates: SectorTemplate[] = SECTOR_SPECS.map((spec) => ({
  id: spec.id,
  nameAr: spec.nameAr,
  nameEn: spec.nameEn,
  product: spec.product,
  build: (options) => buildSectorProject(spec, options),
}));

export function findSector(id: string | null | undefined): SectorTemplate | undefined {
  return sectorTemplates.find((template) => template.id === id);
}

/** The project a new account starts with, given the sector they picked at sign-up. */
export function projectForSector(sectorId: string | null | undefined, now?: string): FlowProject | null {
  const template = findSector(sectorId);
  return template ? template.build(now ? { now } : {}) : null;
}
