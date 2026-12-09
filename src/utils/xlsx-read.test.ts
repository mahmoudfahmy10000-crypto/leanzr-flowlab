import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { buildXlsx } from './xlsx.ts';
import { readXlsx } from './xlsx-read.ts';

const encoder = new TextEncoder();

/** A zip built the way Excel builds one: deflated parts, and a shared-string table. */
function zipOf(files: { name: string; text: string }[], deflate: boolean): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const raw = encoder.encode(file.text);
    const body = deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
    const nameBytes = encoder.encode(file.name);
    const local = new Uint8Array(30 + nameBytes.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(8, deflate ? 8 : 0, true);
    view.setUint32(18, body.length, true);
    view.setUint32(22, raw.length, true);
    view.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    chunks.push(local, body);

    const header = new Uint8Array(46 + nameBytes.length);
    const headerView = new DataView(header.buffer);
    headerView.setUint32(0, 0x02014b50, true);
    headerView.setUint16(4, 20, true);
    headerView.setUint16(6, 20, true);
    headerView.setUint16(10, deflate ? 8 : 0, true);
    headerView.setUint32(20, body.length, true);
    headerView.setUint32(24, raw.length, true);
    headerView.setUint16(28, nameBytes.length, true);
    headerView.setUint32(42, offset, true);
    header.set(nameBytes, 46);
    central.push(header);
    offset += local.length + body.length;
  }
  const centralSize = central.reduce((total, entry) => total + entry.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const output = new Uint8Array(all.reduce((total, chunk) => total + chunk.length, 0));
  let cursor = 0;
  for (const chunk of all) { output.set(chunk, cursor); cursor += chunk.length; }
  return output;
}

const SHEET = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>42</v></c><c r="C2" t="s"><v>4</v></c></row>
<row r="4"><c r="A4" t="inlineStr"><is><t>OP-030</t></is></c><c r="B4"><v>55.5</v></c></row>
</sheetData></worksheet>`;

const WORKBOOK = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="المهام" sheetId="1" r:id="rId1"/></sheets></workbook>`;
const RELS = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
const SHARED = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="5" uniqueCount="5"><si><t>الكود</t></si><si><t>الزمن</t></si><si><t>الاسم</t></si><si><t>OP-010</t></si><si><t>قص الخامة</t></si></sst>`;

const excelLike = () => zipOf([
  { name: 'xl/workbook.xml', text: WORKBOOK },
  { name: 'xl/_rels/workbook.xml.rels', text: RELS },
  { name: 'xl/sharedStrings.xml', text: SHARED },
  { name: 'xl/worksheets/sheet1.xml', text: SHEET },
], true);

test('a workbook this app wrote reads back with the same values', async () => {
  const bytes = buildXlsx([
    { name: 'التوزيع', rows: [['المحطة', 'الزمن (ث)', 'النوع'], ['ST-01', 42, 'VA'], [null, null, 'NVAR']] },
    { name: 'التكلفة', rows: [['البند', 'القيمة'], ['التاكت (ث)', 208.8]] },
  ]);
  const sheets = await readXlsx(bytes);
  assert.deepEqual(sheets.map((sheet) => sheet.name), ['التوزيع', 'التكلفة']);
  assert.deepEqual(sheets[0].rows[0], ['المحطة', 'الزمن (ث)', 'النوع']);
  assert.deepEqual(sheets[0].rows[1], ['ST-01', 42, 'VA']);
  assert.deepEqual(sheets[0].rows[2], [null, null, 'NVAR'], 'a blank cell comes back empty, not as a zero');
  assert.deepEqual(sheets[1].rows[1], ['التاكت (ث)', 208.8]);
});

test('a workbook saved by Excel reads too: deflated parts, shared strings, gaps between rows', async () => {
  const sheets = await readXlsx(excelLike());
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].name, 'المهام');
  assert.deepEqual(sheets[0].rows[0], ['الكود', 'الزمن', 'الاسم']);
  assert.deepEqual(sheets[0].rows[1], ['OP-010', 42, 'قص الخامة']);
  assert.deepEqual(sheets[0].rows[2], [], 'a skipped row stays empty rather than shifting the rest up');
  assert.deepEqual(sheets[0].rows[3], ['OP-030', 55.5]);
});

test('something that is not a workbook is refused instead of half-read', async () => {
  await assert.rejects(() => readXlsx(encoder.encode('this is a CSV, not a workbook')), /not_a_workbook/);
});

// ---- the import a plant actually uses: a sheet they filled in Excel, validated row by row
import { parseTasksWorkbook } from './export-import.ts';
import type { Workstation } from '../types/flowlab.ts';

const stations = (): Workstation[] => [
  { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 1 },
  { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1 },
];
const HEADER = ['Code', 'Name', 'Duration_s', 'Category', 'Station_Code', 'Predecessors', 'Ergonomics'];

const workbook = (rows: (string | number | null)[][]) => buildXlsx([{ name: 'Tasks', rows: [HEADER, ...rows] }]);

test('a sheet filled in Excel imports through the same validation as a CSV', async () => {
  const result = await parseTasksWorkbook(workbook([
    ['OP-010', 'قص الصاج', 42, 'VA', 'ST-01', '', 'low'],
    ['OP-020', 'لحام النقاط', 55, 'VA', 'ST-02', 'OP-010', 'high'],
  ]), stations());
  assert.deepEqual(result.errors, []);
  assert.equal(result.tasks.length, 2);
  assert.equal(result.tasks[0].assignedStationId, 'st-1');
  assert.equal(result.tasks[1].duration, 55);
  assert.deepEqual(result.tasks[1].predecessors, [result.tasks[0].id]);
});

test('a wrong row in the sheet is named, and nothing is imported', async () => {
  const result = await parseTasksWorkbook(workbook([
    ['OP-010', 'قص الصاج', 'سريع', 'VA', 'ST-01', '', 'low'],
    ['OP-020', 'لحام النقاط', 55, 'VA', 'ST-09', 'OP-010', 'high'],
  ]), stations());
  assert.equal(result.tasks.length, 0, 'a single bad row stops the whole import');
  assert.ok(result.errors.some((error) => /Row 2: Duration_s/.test(error)), result.errors.join(' | '));
  assert.ok(result.errors.some((error) => /Unknown station code/.test(error)), result.errors.join(' | '));
});

test('a file that is not a workbook, and a sheet with no rows, are refused in words', async () => {
  const notWorkbook = await parseTasksWorkbook(encoder.encode('Code,Name\nOP-010,قص'), stations());
  assert.equal(notWorkbook.tasks.length, 0);
  assert.match(notWorkbook.errors[0], /not a readable Excel workbook/);

  const empty = await parseTasksWorkbook(buildXlsx([{ name: 'Tasks', rows: [HEADER] }]), stations());
  assert.equal(empty.tasks.length, 0);
  assert.match(empty.errors[0], /no rows under its header/);
});

test('a row that ends in blank cells imports as blank, not as a broken row', async () => {
  // Excel and this app's writer both drop trailing empty cells, so the row comes back short.
  const result = await parseTasksWorkbook(buildXlsx([{ name: 'Tasks', rows: [
    ['Code', 'Name', 'Duration_s', 'Category', 'Station_Code', 'Predecessors', 'Ergonomics', 'Description'],
    ['OP-010', 'قص الصاج', 42, 'VA', 'ST-01'],
    ['OP-020', 'لحام النقاط', 55, 'VA', 'ST-02', 'OP-010', 'high'],
  ] }]), stations());
  assert.deepEqual(result.errors, []);
  assert.equal(result.tasks.length, 2);
  assert.equal(result.tasks[0].ergonomics, 'low', 'the blank ergonomics column falls back to its default');
});
