import test from 'node:test';
import assert from 'node:assert/strict';
import { buildXlsx, columnName, safeSheetName } from './xlsx.ts';
import { packageSheets, packageFileName } from './excel-package.ts';
import { sampleProjects } from './sample-projects.ts';
import { withDefaults } from './project-defaults.ts';
import { calculateLineMetrics } from './engineering-math.ts';

const decoder = new TextDecoder();

/** Walk the zip this writer produces (every entry stored) and read one part back. */
function entries(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const found = new Map<string, string>();
  let cursor = 0;
  while (cursor + 30 <= bytes.length && view.getUint32(cursor, true) === 0x04034b50) {
    const method = view.getUint16(cursor + 8, true);
    const size = view.getUint32(cursor + 18, true);
    const nameLength = view.getUint16(cursor + 26, true);
    const extraLength = view.getUint16(cursor + 28, true);
    const name = decoder.decode(bytes.subarray(cursor + 30, cursor + 30 + nameLength));
    assert.equal(method, 0, `${name} is stored, so it can be read without a compressor`);
    const start = cursor + 30 + nameLength + extraLength;
    found.set(name, decoder.decode(bytes.subarray(start, start + size)));
    cursor = start + size;
  }
  return found;
}

test('the writer produces a real zip with the parts a workbook needs', () => {
  const bytes = buildXlsx([{ name: 'التوزيع', rows: [['محطة', 42], [null, 1.5]] }]);
  assert.equal(bytes[0], 0x50, 'PK');
  assert.equal(bytes[1], 0x4b, 'PK');
  assert.equal(new DataView(bytes.buffer).getUint32(bytes.length - 22, true), 0x06054b50, 'the central directory ends the file');
  const parts = entries(bytes);
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml']) {
    assert.ok(parts.has(part), `${part} is in the package`);
  }
  assert.match(parts.get('xl/workbook.xml')!, /name="التوزيع"/);
});

test('numbers stay numbers, blanks stay blank, and text is escaped', () => {
  const bytes = buildXlsx([{ name: 'Sheet1', rows: [['R&D <line>', 42, null, '']] }]);
  const sheet = entries(bytes).get('xl/worksheets/sheet1.xml')!;
  assert.match(sheet, /<c r="A1" t="inlineStr"><is><t xml:space="preserve">R&amp;D &lt;line&gt;<\/t><\/is><\/c>/);
  assert.match(sheet, /<c r="B1"><v>42<\/v><\/c>/, 'a number is a value Excel can sum');
  assert.doesNotMatch(sheet, /r="C1"/, 'a null is an empty cell, not a zero');
  assert.doesNotMatch(sheet, /r="D1"/, 'an empty string is an empty cell too');
});

test('sheet names are cut to what Excel accepts and columns are named past Z', () => {
  assert.equal(safeSheetName('a'.repeat(40)).length, 31);
  assert.equal(safeSheetName('bad[name]:*?/\\'), 'bad name');
  assert.equal(safeSheetName('   '), 'Sheet');
  assert.equal(columnName(0), 'A');
  assert.equal(columnName(25), 'Z');
  assert.equal(columnName(26), 'AA');
  assert.equal(columnName(27), 'AB');
});

test('the package carries the assignment, the yamazumi and the cost of the same line', () => {
  const project = withDefaults(structuredClone(sampleProjects[0]));
  const metrics = calculateLineMetrics(project.stations, project.tasks, project.operatingParams);
  const sheets = packageSheets(project, metrics, 'ar');
  assert.deepEqual(sheets.map((sheet) => sheet.name), ['التوزيع', 'اليوامازومي', 'التكلفة']);

  const assignment = sheets[0].rows;
  assert.equal(assignment[0][0], 'المحطة');
  // One row per task, plus the header, plus any unassigned task listed at the end.
  assert.equal(assignment.length, 1 + project.tasks.length + metrics.unassignedTasks.length);
  const firstTaskRow = assignment[1];
  assert.equal(typeof firstTaskRow[5], 'number', 'the task time is a number');
  // A station's own numbers appear once, on its first row, so the sheet does not repeat them.
  assert.equal(assignment[2][1], null);

  const yamazumi = sheets[1].rows;
  assert.equal(yamazumi.length, 1 + metrics.stationCalculations.length);
  assert.equal(yamazumi[1][8], Math.round(metrics.stationCalculations[0].stationCycleTime * 100) / 100);

  const cost = sheets[2].rows;
  const row = (label: string) => cost.find((entry) => entry[0] === label)?.[1];
  assert.equal(row('التاكت (ث)'), Math.round(metrics.taktTimeSeconds * 100) / 100);
  assert.equal(row('العملة'), project.costing?.currency);
});

test('a line with no selling price reports no margin instead of inventing one', () => {
  const base = withDefaults(structuredClone(sampleProjects[0]));
  const project = { ...base, costing: { ...base.costing!, labourRatePerHour: 60, pricePerUnit: undefined } };
  const metrics = calculateLineMetrics(project.stations, project.tasks, project.operatingParams);
  const cost = packageSheets(project, metrics, 'ar')[2].rows;
  const row = (label: string) => cost.find((entry) => entry[0] === label)?.[1];
  assert.equal(row('سعر بيع القطعة'), null, 'no price is an empty cell');
  assert.equal(row('هامش القطعة'), null, 'and therefore no margin');
  assert.equal(typeof row('التكلفة الكلية للوحدة'), 'number', 'the cost itself is still there');

  // And with no labour rate at all, the unit cost is empty rather than zero.
  const unrated = { ...base, costing: { ...base.costing!, labourRatePerHour: 0, pricePerUnit: 100 } };
  const unratedCost = packageSheets(unrated, metrics, 'ar')[2].rows;
  const unratedRow = (label: string) => unratedCost.find((entry) => entry[0] === label)?.[1];
  assert.equal(unratedRow('تكلفة العمل للوحدة'), null, 'no rate means no invented cost');
  assert.equal(unratedRow('هامش القطعة'), null, 'and no margin either');
});

test('the package follows the language it is asked for, and the file is named after the line', () => {
  const project = withDefaults(structuredClone(sampleProjects[0]));
  const metrics = calculateLineMetrics(project.stations, project.tasks, project.operatingParams);
  assert.deepEqual(packageSheets(project, metrics, 'en').map((sheet) => sheet.name), ['Assignment', 'Yamazumi', 'Cost']);
  assert.match(packageFileName({ ...project, name: 'خط تجميع/المروحة' }), /^خط_تجميع_المروحة_package\.xlsx$/);
});
