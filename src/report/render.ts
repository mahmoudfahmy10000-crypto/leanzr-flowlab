/**
 * Draws the one-page shift report for the PDF. Canvas is used because the browser
 * shapes Arabic correctly; the PDF writer then wraps the page as an image.
 * Every value comes from the caller: a null renders as a dash, never as a zero.
 */
export interface ReportStationRow {
  code: string;
  name: string;
  workers: string;
  stageTime: number | null;
  perHour: number | null;
}
export interface ReportData {
  locale: 'ar' | 'en';
  projectName: string;
  partNumber: string;
  plantLocation: string;
  date: string;
  status: string;
  statusLabel: string;
  takt: number | null;
  cycle: number | null;
  efficiency: number | null;
  vaPercent: number | null;
  operators: number;
  demandPerShift: number | null;
  capacityPerShift: number | null;
  capacityPerHour: number | null;
  costPerUnit: number | null;
  labourPerUnit: number | null;
  monthlyLabour: number | null;
  currency: string;
  stations: ReportStationRow[];
  notes: string[];
  labels: Record<string, string>;
}

const PAGE_W = 1654;   // A4 at 200 dpi
const PAGE_H = 2339;
const MARGIN = 96;

export function renderReportCanvas(data: ReportData): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const rtl = data.locale === 'ar';
  const right = PAGE_W - MARGIN;
  const left = MARGIN;
  const anchorX = rtl ? right : left;
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = rtl ? 'right' : 'left';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  ctx.fillStyle = '#0f172a';

  const font = (size: number, weight = 400) =>
    `${weight} ${size}px "Segoe UI", Tahoma, "Noto Naskh Arabic", "Noto Sans Arabic", Arial, sans-serif`;
  const text = (value: string, x: number, y: number, size: number, weight = 400, color = '#0f172a', align?: CanvasTextAlign) => {
    ctx.font = font(size, weight);
    ctx.fillStyle = color;
    ctx.textAlign = align ?? (rtl ? 'right' : 'left');
    ctx.fillText(value, x, y);
    ctx.textAlign = rtl ? 'right' : 'left';
  };
  const num = (value: number | null, digits = 1, suffix = '') =>
    value === null || !Number.isFinite(value) ? '—' : `${value.toFixed(digits)}${suffix}`;

  let y = MARGIN + 40;
  text(data.projectName, anchorX, y, 54, 700);
  y += 46;
  text(`${data.partNumber || '—'} · ${data.plantLocation || '—'}`, anchorX, y, 28, 400, '#475569');
  text(data.date, rtl ? left : right, y, 28, 400, '#475569', rtl ? 'left' : 'right');

  y += 40;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(left, y);
  ctx.lineTo(right, y);
  ctx.stroke();

  const cells: { label: string; value: string }[] = [
    { label: data.labels.takt, value: num(data.takt, 1, 's') },
    { label: data.labels.cycle, value: num(data.cycle, 1, 's') },
    { label: data.labels.capacityPerShift, value: num(data.capacityPerShift, 0) },
    { label: data.labels.demandPerShift, value: num(data.demandPerShift, 0) },
    { label: data.labels.operators, value: String(data.operators) },
    { label: data.labels.efficiency, value: num(data.efficiency, 1, '%') },
    { label: data.labels.va, value: num(data.vaPercent, 1, '%') },
    { label: data.labels.costPerUnit, value: num(data.costPerUnit, 2, ` ${data.currency}`) },
    { label: data.labels.labourPerUnit, value: num(data.labourPerUnit, 2, ` ${data.currency}`) },
    { label: data.labels.monthlyLabour, value: num(data.monthlyLabour, 0, ` ${data.currency}`) },
  ];
  const columns = 3;
  const cellW = (right - left) / columns;
  const cellH = 132;
  const gridTop = y + 40;
  cells.forEach((cell, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;
    const x = rtl ? right - column * cellW : left + column * cellW;
    const top = gridTop + row * cellH;
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(rtl ? x - cellW + 12 : x, top, cellW - 12, cellH - 12);
    text(cell.label, x - 16, top + 44, 24, 400, '#64748b');
    // A long figure shrinks instead of running past the cell border.
    text(cell.value, x - 16, top + 96, cell.value.length > 9 ? 30 : 42, 700);
  });
  y = gridTop + Math.ceil(cells.length / columns) * cellH + 30;

  // Yamazumi: every station's time against the customer takt, in one glance.
  const chartH = 300;
  const times = data.stations.map((row) => row.stageTime).filter((value): value is number => value !== null && value > 0);
  const peak = Math.max(...times, data.takt ?? 0, 1) * 1.12;
  text(data.labels.yamazumi, anchorX, y, 32, 700);
  y += 28;
  const chartTop = y;
  const chartBottom = chartTop + chartH;
  const slot = (right - left) / Math.max(1, data.stations.length);
  const barW = Math.min(120, slot * 0.6);
  data.stations.forEach((row, index) => {
    const value = row.stageTime;
    const barH = value === null ? 0 : Math.max(0, (value / peak) * chartH);
    const overTakt = value !== null && data.takt !== null && value > data.takt;
    const x = rtl ? right - slot * (index + 0.5) - barW / 2 : left + slot * (index + 0.5) - barW / 2;
    ctx.fillStyle = value === null ? '#cbd5e1' : overTakt ? '#e11d48' : '#059669';
    ctx.fillRect(x, chartBottom - barH, barW, barH);
    text(row.code, x + barW / 2, chartBottom + 30, 20, 600, '#334155', 'center');
    text(value === null ? '—' : `${value.toFixed(1)}s`, x + barW / 2, chartBottom - barH - 10, 20, 600, '#334155', 'center');
  });
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(left, chartBottom);
  ctx.lineTo(right, chartBottom);
  ctx.stroke();
  if (data.takt !== null && data.takt > 0) {
    const taktY = chartBottom - (data.takt / peak) * chartH;
    ctx.strokeStyle = '#0891b2';
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ctx.moveTo(left, taktY);
    ctx.lineTo(right, taktY);
    ctx.stroke();
    ctx.setLineDash([]);
    text(`${data.labels.takt}: ${data.takt.toFixed(1)}s`, rtl ? left : right, taktY - 10, 22, 600, '#0e7490', rtl ? 'left' : 'right');
  }
  y = chartBottom + 70;

  text(data.labels.stations, anchorX, y, 32, 700);
  y += 24;
  const rowH = 52;
  const columnsX = rtl
    ? [right, right - 220, right - 700, right - 900]
    : [left, left + 220, left + 700, left + 900];
  const headers = [data.labels.station, data.labels.workers, data.labels.stageTime, data.labels.perHour];
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(left, y, right - left, rowH);
  headers.forEach((header, index) => text(header, columnsX[index], y + 34, 24, 600, '#334155'));
  y += rowH;
  for (const row of data.stations) {
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(left, y + rowH);
    ctx.lineTo(right, y + rowH);
    ctx.stroke();
    const values = [`${row.code} · ${row.name}`, row.workers || '—', num(row.stageTime, 1, 's'), num(row.perHour, 0)];
    values.forEach((value, index) => text(value, columnsX[index], y + 34, 24, index === 0 ? 600 : 400));
    y += rowH;
  }

  y += 40;
  const statusColor = data.status === 'valid' ? '#047857' : '#b45309';
  text(`${data.labels.status}: ${data.statusLabel}`, anchorX, y, 28, 700, statusColor);
  y += 40;
  for (const note of data.notes.slice(0, 8)) {
    text(`• ${note}`, anchorX, y, 21, 400, '#475569');
    y += 30;
  }
  text(data.labels.generated, anchorX, PAGE_H - MARGIN, 20, 400, '#94a3b8');
  return canvas;
}
