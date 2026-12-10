import React, { useMemo, useState } from 'react';
import { buttonClass, inputClass } from './Shell.tsx';
import { calculateQuotation } from '../utils/quotation.ts';

export function QuotationPanel({
  defaultProductName,
  standardSecondsPerUnit,
}: {
  defaultProductName: string;
  standardSecondsPerUnit: number | null;
}) {
  const [productName, setProductName] = useState(defaultProductName || 'منتج جديد');
  const [currency, setCurrency] = useState('EGP');
  const [overrideSeconds, setOverrideSeconds] = useState<string>('');
  const [batchQuantity, setBatchQuantity] = useState(1000);
  const [oeePercent, setOeePercent] = useState(85);
  const [hourlyLaborRate, setHourlyLaborRate] = useState(90);
  const [changeoverMinutes, setChangeoverMinutes] = useState(30);
  const [materialCostPerUnit, setMaterialCostPerUnit] = useState(25);
  const [overheadPercent, setOverheadPercent] = useState(15);
  const [targetMarginPercent, setTargetMarginPercent] = useState(25);

  const effectiveSeconds = overrideSeconds.trim()
    ? Math.max(0, Number(overrideSeconds) || 0)
    : (standardSecondsPerUnit ?? 0);

  const quote = useMemo(
    () => calculateQuotation({
      productName,
      currency,
      standardSecondsPerUnit: effectiveSeconds,
      batchQuantity,
      oeePercent,
      hourlyLaborRate,
      changeoverMinutes,
      materialCostPerUnit,
      overheadPercent,
      targetMarginPercent,
    }),
    [
      productName, currency, effectiveSeconds, batchQuantity, oeePercent,
      hourlyLaborRate, changeoverMinutes, materialCostPerUnit, overheadPercent, targetMarginPercent,
    ],
  );

  return (
    <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-cyan-300">
            ورقة تسعير أمر التصنيع والمناقصات (Production Quotation)
          </div>
          <p className="text-slate-400">
            تدمج الزمن القياسي (من الفيديو أو BasicMOST) مع الـ OEE والعمالة والتغيير السريع والخامات لإخراج سعر بيع فوري.
          </p>
        </div>
        <button type="button" className={buttonClass} onClick={() => window.print()}>
          طباعة عرض السعر
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <label className="space-y-1 sm:col-span-2">
          <span className="text-slate-400">اسم المنتج / المناقصة</span>
          <input className={inputClass} value={productName} onChange={(e) => setProductName(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className="text-slate-400">العملة</span>
          <select className={inputClass} value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {['EGP', 'USD', 'EUR', 'SAR', 'AED', 'GBP'].map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-slate-400">الزمن القياسي (ثانية/قطعة)</span>
          <input
            type="number"
            className={inputClass}
            placeholder={standardSecondsPerUnit ? `${standardSecondsPerUnit.toFixed(1)} (تلقائي)` : '0'}
            value={overrideSeconds}
            onChange={(e) => setOverrideSeconds(e.target.value)}
          />
        </label>
        <label className="space-y-1">
          <span className="text-slate-400">حجم الطلبية (قطعة)</span>
          <input type="number" min="1" className={inputClass} value={batchQuantity} onChange={(e) => setBatchQuantity(Math.max(1, Number(e.target.value) || 1))} />
        </label>
        <label className="space-y-1">
          <span className="text-slate-400">كفاءة الخط OEE %</span>
          <input type="number" min="10" max="100" className={inputClass} value={oeePercent} onChange={(e) => setOeePercent(Number(e.target.value) || 85)} />
        </label>
        <label className="space-y-1">
          <span className="text-slate-400">تكلفة ساعة العامل ({currency})</span>
          <input type="number" min="0" className={inputClass} value={hourlyLaborRate} onChange={(e) => setHourlyLaborRate(Number(e.target.value) || 0)} />
        </label>
        <label className="space-y-1">
          <span className="text-slate-400">زمن التغيير SMED (دقيقة)</span>
          <input type="number" min="0" className={inputClass} value={changeoverMinutes} onChange={(e) => setChangeoverMinutes(Number(e.target.value) || 0)} />
        </label>
        <label className="space-y-1">
          <span className="text-slate-400">تكلفة الخامة / قطعة ({currency})</span>
          <input type="number" min="0" className={inputClass} value={materialCostPerUnit} onChange={(e) => setMaterialCostPerUnit(Number(e.target.value) || 0)} />
        </label>
        <label className="space-y-1">
          <span className="text-slate-400">مصاريف غير مباشرة %</span>
          <input type="number" min="0" max="200" className={inputClass} value={overheadPercent} onChange={(e) => setOverheadPercent(Number(e.target.value) || 0)} />
        </label>
        <label className="space-y-1">
          <span className="text-slate-400">هامش الربح المستهدف %</span>
          <input type="number" min="0" max="80" className={inputClass} value={targetMarginPercent} onChange={(e) => setTargetMarginPercent(Number(e.target.value) || 0)} />
        </label>
      </div>

      <div className="grid gap-2 rounded-lg border border-slate-800 bg-slate-950 p-3 sm:grid-cols-4">
        <div>
          <div className="text-slate-400">تكلفة العمالة + التغيير</div>
          <div className="text-base font-bold tabular-nums text-slate-100">
            {(quote.directLaborPerUnit + quote.changeoverCostPerUnit).toFixed(2)} {currency}
          </div>
          <div className="text-[10px] text-slate-500">زمن فعلي: {quote.effectiveMinutesPerUnit} د/قطعة</div>
        </div>
        <div>
          <div className="text-slate-400">إجمالي تكلفة القطعة</div>
          <div className="text-base font-bold tabular-nums text-amber-300">
            {quote.totalUnitCost.toFixed(2)} {currency}
          </div>
        </div>
        <div>
          <div className="text-slate-400">سعر البيع المقترح / قطعة</div>
          <div className="text-lg font-bold tabular-nums text-emerald-400">
            {quote.quotedUnitPrice.toFixed(2)} {currency}
          </div>
        </div>
        <div>
          <div className="text-slate-400">إجمالي الطلبية / صافي الربح</div>
          <div className="text-base font-bold tabular-nums text-cyan-300">
            {quote.batchQuotedRevenue.toLocaleString('ar-EG')} {currency}
          </div>
          <div className="text-[10px] text-emerald-400">ربح: {quote.batchTotalProfit.toLocaleString('ar-EG')} {currency}</div>
        </div>
      </div>
    </section>
  );
}
