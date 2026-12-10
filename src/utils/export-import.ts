/** File imports are parsed and validated completely before a caller can commit them. */
import type { Task, Workstation, TaskCategory, ErgonomicRating, ProductModel } from '../types/flowlab.ts';
import { validateLineModel, validateProject } from './project-validation.ts';
import { readXlsx, type ReadCell } from './xlsx-read.ts';

const CSV_HEADERS = ['Code', 'Name', 'Duration_s', 'Category', 'Station_Code', 'Predecessors', 'Ergonomics', 'Description', 'Required_Skills', 'Tools_And_Fixtures', 'Kind', 'Fixed', 'Zone', 'Apart_From', 'Models', 'Station_Department', 'Material_Per_Unit'];

/** A blank template an engineer can fill in Excel and import back. */
export function taskImportTemplate(): string {
  const header = CSV_HEADERS.join(',');
  const rows = [
    ['OP-010', 'قص الخامة', '42', 'VA', 'ST-01', '', 'low', '', '', '', 'manual', 'no', '', '', '', '', '1'],
    ['OP-020', 'لحام النقاط', '55', 'VA', 'ST-02', 'OP-010', 'low', '', '["welding"]', '["fixture-1"]', 'machine', 'yes', 'WELD', '', '', '', '2'],
  ];
  return [header, ...rows.map((row) => row.map(escapeCSV).join(','))].join('\r\n');
}

const escapeCSV = (value: string | number | undefined): string => {
  const text = String(value ?? '');
  return /[,"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function exportTasksToCSV(tasks: Task[], stations: Workstation[], models: ProductModel[] = []): string {
  const stationMap = new Map(stations.map(station => [station.id, station.code]));
  const modelName = new Map(models.map(model => [model.id, model.name]));
  const stationDepartment = new Map(stations.map(station => [station.id, (station.department ?? '').trim()]));
  const taskMap = new Map(tasks.map(task => [task.id, task.code]));
  const rows = tasks.map(task => [
    task.code,
    task.name,
    task.duration,
    task.category,
    task.assignedStationId ? (stationMap.get(task.assignedStationId) ?? task.assignedStationId) : 'UNASSIGNED',
    task.predecessors.map(id => taskMap.get(id) ?? id).join(';'),
    task.ergonomics,
    task.description,
    task.requiredSkills === undefined ? '' : JSON.stringify(task.requiredSkills),
    task.toolsAndFixtures === undefined ? '' : JSON.stringify(task.toolsAndFixtures),
    task.kind ?? '',
    task.fixedStation ? 'yes' : '',
    task.zoneId ?? '',
    (task.apartFrom ?? []).map(id => taskMap.get(id) ?? id).join(';'),
    (task.modelIds ?? []).map(id => modelName.get(id) ?? id).join(';'),
    // The station's department travels with the sheet so the crew model survives the round trip.
    task.assignedStationId ? (stationDepartment.get(task.assignedStationId) ?? '') : '',
    // What the step consumes of raw material for one piece, so the material requirement survives the trip.
    task.materialPerUnit === undefined ? '' : task.materialPerUnit,
  ].map(escapeCSV).join(','));
  return [CSV_HEADERS.join(','), ...rows].join('\r\n');
}

export function downloadFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function parseProjectJSON(text: string): ReturnType<typeof validateProject> {
  let candidate: unknown;
  try {
    candidate = JSON.parse(text);
  } catch {
    return { valid: false, issues: [{ code: 'json.parse', path: '$', message: 'The file is not valid JSON. Correct its syntax before importing.' }] };
  }
  return validateProject(candidate);
}


/** An importer's errors are read by the supervisor, so they are said in the screen's language. */
export type ImportTranslate = (key: string, params?: Record<string, string | number>) => string;

/** Fill a sentence's placeholders without a translator, which is what the English fallback is. */
const fillSentence = (key: string, params?: Record<string, string | number>) =>
  params ? key.replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name] ?? '')) : key;

const sayWith = (t?: ImportTranslate) => (key: string, params?: Record<string, string | number>) =>
  (t ? t(key, params) : fillSentence(key, params));

interface CSVRecord { fields: string[]; line: number }

/** Parse records, rather than physical lines, so quoted CR/LF and escaped quotes survive. */
export function parseCSVRecords(text: string, t?: ImportTranslate): { records: CSVRecord[]; errors: string[] } {
  const say = sayWith(t);
  const records: CSVRecord[] = [];
  let fields: string[] = [];
  let field = '';
  let state: 'start' | 'unquoted' | 'quoted' | 'closed' = 'start';
  let line = 1;
  let recordLine = 1;
  const source = text.replace(/^\uFEFF/, '');
  const finishField = () => { fields.push(field); field = ''; state = 'start'; };
  const finishRecord = () => { finishField(); records.push({ fields, line: recordLine }); fields = []; };

  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (state === 'quoted') {
      if (char === '"') {
        if (source[index + 1] === '"') { field += '"'; index++; }
        else state = 'closed';
      } else {
        field += char;
        if (char === '\n' || (char === '\r' && source[index + 1] !== '\n')) line++;
      }
      continue;
    }
    if (char === ',') { finishField(); continue; }
    if (char === '\n' || char === '\r') {
      finishRecord();
      if (char === '\r' && source[index + 1] === '\n') index++;
      recordLine = ++line;
      continue;
    }
    if (char === '"' && state === 'start') { state = 'quoted'; continue; }
    if (char === '"' || state === 'closed') {
      return { records: [], errors: [say('Row {row}: Invalid CSV quoting. Quote the entire field and escape embedded quotes as "".', { row: line })] };
    }
    field += char;
    state = 'unquoted';
  }
  if (state === 'quoted') return { records: [], errors: [say('Row {row}: Unterminated quoted CSV field.', { row: recordLine })] };
  if (field.length || fields.length || state !== 'start') finishRecord();
  return { records, errors: [] };
}

type CSVColumn = 'code' | 'name' | 'duration' | 'category' | 'station' | 'predecessors' | 'ergonomics' | 'description' | 'skills' | 'tools' | 'kind' | 'fixed' | 'zone' | 'apart' | 'models' | 'station_department' | 'material';
const HEADER_FIELDS: Record<string, CSVColumn> = {
  code: 'code', name: 'name', duration_s: 'duration', duration: 'duration',
  category: 'category', station_code: 'station', station: 'station', predecessors: 'predecessors',
  ergonomics: 'ergonomics', description: 'description', required_skills: 'skills', skills: 'skills',
  tools_and_fixtures: 'tools', tools: 'tools',
  kind: 'kind', fixed: 'fixed', zone: 'zone', apart_from: 'apart', apart: 'apart',
  models: 'models', model_ids: 'models', part_numbers: 'models',
  station_department: 'station_department', department: 'station_department',
  material_per_unit: 'material', material: 'material',
};
let importSequence = 0;
const newTaskId = (): string => `imported-task-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${++importSequence}-${Math.random().toString(36).slice(2)}`}`;

export function parseTasksCSV(csvText: string, existingStations: Workstation[], models: ProductModel[] = [], t?: ImportTranslate): { tasks: Task[]; errors: string[]; stationDepartments: Record<string, string> } {
  const say = sayWith(t);
  const parsed = parseCSVRecords(csvText, t);
  if (parsed.errors.length) return { tasks: [], errors: parsed.errors, stationDepartments: {} };
  if (parsed.records.length < 2) return { tasks: [], errors: [say('CSV file is empty or missing data rows.')], stationDepartments: {} };

  const errors: string[] = [];
  const columns = new Map<CSVColumn, number>();
  parsed.records[0].fields.forEach((header, index) => {
    const key = header.trim().toLowerCase();
    const column = Object.hasOwn(HEADER_FIELDS, key) ? HEADER_FIELDS[key] : undefined;
    if (!column) errors.push(say('Header column {index}: Unknown column "{header}". Use the exported CSV template.', { index: index + 1, header }));
    else if (columns.has(column)) errors.push(say('Header column {index}: Duplicate column "{header}".', { index: index + 1, header }));
    else columns.set(column, index);
  });
  for (const [field, label] of [['code', 'Code'], ['name', 'Name'], ['duration', 'Duration_s']] as const) {
    if (!columns.has(field)) errors.push(say('Required column "{label}" was not found in CSV header.', { label }));
  }
  const stationIssues = validateLineModel(existingStations, []);
  errors.push(...stationIssues.map(issue => `${issue.path}: ${issue.message}`));
  if (errors.length) return { tasks: [], errors, stationDepartments: {} };

  const stationMap = new Map(existingStations.map(station => [station.code.trim().toUpperCase(), station.id]));
  // A department written on the sheet belongs to the station, so it is collected once per station
  // and handed back with the tasks instead of being written onto a task.
  const stationDepartments: Record<string, string> = {};
  const codeMap = new Map<string, string>();
  const tasks: Task[] = [];
  const pendingPredecessors: { task: Task; text: string; line: number }[] = [];
  const pendingApart: { task: Task; text: string; line: number }[] = [];

  for (const { fields, line } of parsed.records.slice(1)) {
    if (fields.length !== parsed.records[0].fields.length) {
      errors.push(say('Row {row}: Expected {expected} columns, received {actual}.', { row: line, expected: parsed.records[0].fields.length, actual: fields.length }));
      continue;
    }
    const get = (column: CSVColumn) => columns.has(column) ? fields[columns.get(column)!] : '';
    const code = get('code').trim();
    const name = get('name');
    const durationText = get('duration').trim();
    const duration = Number(durationText);
    if (!code) errors.push(say('Row {row}: Code must not be empty.', { row: line }));
    if (!name.trim()) errors.push(say('Row {row}: Name must not be empty.', { row: line }));
    if (!/^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(durationText) || !Number.isFinite(duration) || duration <= 0) {
      errors.push(say('Row {row}: Duration_s must be a finite positive number; received "{value}".', { row: line, value: durationText }));
    }
    const normalizedCode = code.toUpperCase();
    if (codeMap.has(normalizedCode)) errors.push(say('Row {row}: Duplicate task code "{code}".', { row: line, code }));
    const categoryText = get('category').trim().toUpperCase() || 'VA';
    if (!['VA', 'NVAR', 'NVA'].includes(categoryText)) errors.push(say('Row {row}: Category must be VA, NVAR, or NVA.', { row: line }));
    const ergonomicsText = get('ergonomics').trim().toLowerCase() || 'low';
    if (!['low', 'moderate', 'high'].includes(ergonomicsText)) errors.push(say('Row {row}: Ergonomics must be low, moderate, or high.', { row: line }));
    const stationCode = get('station').trim().toUpperCase();
    let assignedStationId: string | null = null;
    if (stationCode && stationCode !== 'UNASSIGNED') {
      if (!stationMap.has(stationCode)) errors.push(say('Row {row}: Unknown station code "{code}". Add the station or use UNASSIGNED.', { row: line, code: get('station') }));
      else assignedStationId = stationMap.get(stationCode)!;
    }
    const parseList = (column: 'skills' | 'tools'): string[] | undefined => {
      const value = get(column);
      if (!value.trim()) return undefined;
      try {
        const list: unknown = JSON.parse(value);
        if (Array.isArray(list) && list.every(item => typeof item === 'string')) return list;
      } catch { /* The error below identifies the actual invalid CSV field. */ }
      errors.push(say('Row {row}: {column} must be a JSON array of strings.', { row: line, column: column === 'skills' ? 'Required_Skills' : 'Tools_And_Fixtures' }));
      return undefined;
    };
    const task: Task = {
      id: newTaskId(), code, name, duration, category: categoryText as TaskCategory,
      predecessors: [], assignedStationId, ergonomics: ergonomicsText as ErgonomicRating,
      ...(columns.has('description') ? { description: get('description') } : {}),
    };
    const requiredSkills = parseList('skills');
    const toolsAndFixtures = parseList('tools');
    if (requiredSkills !== undefined) task.requiredSkills = requiredSkills;
    if (toolsAndFixtures !== undefined) task.toolsAndFixtures = toolsAndFixtures;
    const kindText = get('kind').trim().toLowerCase();
    if (kindText && !['manual', 'machine'].includes(kindText)) errors.push(say('Row {row}: Kind must be manual or machine; received "{value}".', { row: line, value: get('kind') }));
    else if (kindText) task.kind = kindText as 'manual' | 'machine';
    const fixedText = get('fixed').trim().toLowerCase();
    if (fixedText && !['yes', 'no', 'true', 'false'].includes(fixedText)) errors.push(say('Row {row}: Fixed must be yes or no; received "{value}".', { row: line, value: get('fixed') }));
    else if (fixedText === 'yes' || fixedText === 'true') task.fixedStation = true;
    const zoneText = get('zone').trim();
    if (zoneText) task.zoneId = zoneText;
    // The route is written as part numbers and matched by name or by id. A name this line does
    // not have is a row error: guessing which model was meant is how a step silently disappears.
    const modelsText = get('models').trim();
    if (modelsText && models.length) {
      const byName = new Map(models.map(model => [model.name.trim().toLocaleLowerCase(), model.id]));
      const byId = new Map(models.map(model => [model.id.toLocaleLowerCase(), model.id]));
      const routed: string[] = [];
      for (const token of modelsText.split(/[;,|]/).map(value => value.trim()).filter(Boolean)) {
        const id = byName.get(token.toLocaleLowerCase()) ?? byId.get(token.toLocaleLowerCase());
        if (id) routed.push(id);
        else errors.push(say('Row {row}: Unknown part number "{value}" in Models for task "{code}". Add the model or leave the cell blank for every model.', { row: line, value: token, code }));
      }
      if (routed.length && routed.length < models.length) task.modelIds = routed;
      else if (routed.length === models.length) task.modelIds = undefined;
    } else if (modelsText && !models.length) {
      errors.push(say('Row {row}: Models names part numbers, but this line has none recorded. Add the models or clear the column.', { row: line }));
    }
    const materialText = get('material').trim();
    if (materialText) {
      const value = Number(materialText);
      if (!Number.isFinite(value) || value <= 0) {
        errors.push(say('Row {row}: Material_Per_Unit must be a number greater than zero, or blank.', { row: line }));
      } else {
        task.materialPerUnit = value;
      }
    }
    const apartText = get('apart').trim();
    const departmentText = get('station_department').trim();
    if (departmentText && assignedStationId && !stationDepartments[assignedStationId]) {
      stationDepartments[assignedStationId] = departmentText;
    }
    tasks.push(task);
    if (apartText) pendingApart.push({ task, text: apartText, line });
    codeMap.set(normalizedCode, task.id);
    pendingPredecessors.push({ task, text: get('predecessors'), line });
  }
  for (const { task, text, line } of pendingPredecessors) {
    for (const token of text.split(/[;,|]/).map(value => value.trim()).filter(Boolean)) {
      const id = codeMap.get(token.toUpperCase());
      if (id) task.predecessors.push(id);
      else errors.push(say('Row {row}: Unknown predecessor code "{value}" for task "{code}".', { row: line, value: token, code: task.code }));
    }
  }
  for (const { task, text, line } of pendingApart) {
    for (const token of text.split(/[;,|]/).map(value => value.trim()).filter(Boolean)) {
      const id = codeMap.get(token.toUpperCase());
      if (id) (task.apartFrom ??= []).push(id);
      else errors.push(say('Row {row}: Unknown Apart_From code "{value}" for task "{code}".', { row: line, value: token, code: task.code }));
    }
  }
  if (!errors.length) errors.push(...validateLineModel(existingStations, tasks).map(issue => `${issue.path}: ${issue.message}`));
  return { tasks: errors.length ? [] : tasks, errors, stationDepartments: errors.length ? {} : stationDepartments };
}

/**
 * A sheet as CSV text, so a workbook goes through exactly the validation a CSV file goes through.
 * Excel and this app's own writer both drop trailing empty cells, so a short row is padded to the
 * header's width: a missing cell at the end of a row is a blank, not a broken row.
 */
export function sheetToCSV(rows: ReadCell[][]): string {
  const width = rows[0]?.length ?? 0;
  return rows.map((row) => {
    const padded: ReadCell[] = [...row];
    while (padded.length < width) padded.push(null);
    return padded.map((cell) => escapeCSV(cell === null ? '' : cell)).join(',');
  }).join('\r\n');
}

/**
 * Import tasks from an .xlsx file. Nothing is committed here: the rows are read, turned into the
 * same grid the CSV importer validates, and every problem comes back per row. A file that cannot
 * be read is refused with a sentence, not a stack trace.
 */
export async function parseTasksWorkbook(bytes: Uint8Array, existingStations: Workstation[], models: ProductModel[] = [], t?: ImportTranslate): Promise<{ tasks: Task[]; errors: string[]; stationDepartments: Record<string, string> }> {
  const say = sayWith(t);
  let sheets;
  try {
    sheets = await readXlsx(bytes);
  } catch {
    return { tasks: [], errors: [say('That file is not a readable Excel workbook. Save the sheet as .xlsx or .csv and try again.')], stationDepartments: {} };
  }
  const sheet = sheets.find((candidate) => candidate.rows.length > 1) ?? sheets[0];
  if (!sheet || sheet.rows.length < 2) {
    return { tasks: [], errors: [say('The sheet "{sheet}" has no rows under its header.', { sheet: sheet?.name ?? '' })], stationDepartments: {} };
  }
  return parseTasksCSV(sheetToCSV(sheet.rows), existingStations, models, t);
}
