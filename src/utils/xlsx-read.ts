/**
 * Reading a workbook back: enough of .xlsx to take a sheet of operations a plant filled in
 * Excel and hand it to the validator. Nothing is committed from here; this only turns bytes
 * into rows of text and numbers.
 *
 * Excel saves its parts deflated, so the reader inflates through the browser's own
 * DecompressionStream and falls back to Node's zlib when it runs under test.
 */

/** A cell is a number, the text that was typed, or null when the cell is empty. */
export type ReadCell = string | number | null;

export interface ReadSheet {
  name: string;
  rows: ReadCell[][];
}

const decoder = new TextDecoder();

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const globals = globalThis as unknown as { DecompressionStream?: new (format: string) => TransformStream<Uint8Array, Uint8Array> };
  if (typeof globals.DecompressionStream === 'function') {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const stream = new Blob([copy.buffer as ArrayBuffer]).stream().pipeThrough(new globals.DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const { inflateRawSync } = await import('node:zlib');
  return new Uint8Array(inflateRawSync(bytes));
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

function readZipDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end-of-central-directory record sits at the end, after an optional comment.
  let eocd = -1;
  for (let cursor = bytes.length - 22; cursor >= 0 && cursor >= bytes.length - 22 - 0xffff; cursor -= 1) {
    if (view.getUint32(cursor, true) === 0x06054b50) { eocd = cursor; break; }
  }
  if (eocd < 0) throw new Error('not_a_workbook');
  const count = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  const entries = new Map<string, ZipEntry>();
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error('not_a_workbook');
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    entries.set(name, { name, method, compressedSize, localOffset });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function readEntry(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(entry.localOffset, true) !== 0x04034b50) throw new Error('not_a_workbook');
  const nameLength = view.getUint16(entry.localOffset + 26, true);
  const extraLength = view.getUint16(entry.localOffset + 28, true);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  const raw = bytes.subarray(start, start + entry.compressedSize);
  return entry.method === 0 ? raw : inflateRaw(raw);
}

const unescapeXml = (text: string): string =>
  text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code))).replace(/&amp;/g, '&');

/** Every <t> inside a shared string, in order: Excel splits a formatted cell into runs. */
function sharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const out: string[] = [];
  const items = xml.match(/<si>[\s\S]*?<\/si>/g) ?? [];
  for (const item of items) {
    const runs = item.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? [];
    out.push(runs.map((run) => unescapeXml(run.replace(/<t[^>]*>|<\/t>/g, ''))).join(''));
  }
  return out;
}

function cellValue(attrs: string, body: string | undefined, shared: string[]): string | number | null {
  if (body === undefined) return null;
  const type = /t="([^"]+)"/.exec(attrs)?.[1];
  if (type === 'inlineStr') {
    const runs = body.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? [];
    const text = runs.map((run) => unescapeXml(run.replace(/<t[^>]*>|<\/t>/g, ''))).join('');
    return text === '' ? null : text;
  }
  const raw = /<v[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
  if (raw === undefined) return null;
  if (type === 's') {
    const index = Number(raw);
    return shared[index] ?? null;
  }
  if (type === 'str' || type === 'e') return unescapeXml(raw) || null;
  if (type === 'b') return raw === '1' ? 1 : 0;
  const number = Number(raw);
  return Number.isFinite(number) ? number : unescapeXml(raw) || null;
}

/** A1 → 0, B1 → 1, AA1 → 26. */
function columnIndex(ref: string): number {
  const letters = /^([A-Z]+)/.exec(ref)?.[1] ?? 'A';
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

function parseSheet(xml: string, shared: string[]): ReadCell[][] {
  const rows: ReadCell[][] = [];
  for (const rowMatch of xml.match(/<row[^>]*>[\s\S]*?<\/row>/g) ?? []) {
    const rowNumber = Number(/<row[^>]*\br="(\d+)"/.exec(rowMatch)?.[1] ?? rows.length + 1);
    const cells: ReadCell[] = [];
    for (const cellMatch of rowMatch.match(/<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g) ?? []) {
      const attrs = /^<c\b([^>]*?)\/?>/.exec(cellMatch)?.[1] ?? '';
      const body = /^<c\b[^>]*>([\s\S]*?)<\/c>$/.exec(cellMatch)?.[1];
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const index = ref ? columnIndex(ref) : cells.length;
      const value = cellValue(attrs, body, shared);
      while (cells.length < index) cells.push(null);
      cells[index] = value;
    }
    while (rows.length < rowNumber - 1) rows.push([]);
    rows[rowNumber - 1] = cells;
  }
  return rows;
}

/** Read every sheet of a workbook, in the order the workbook lists them. */
export async function readXlsx(bytes: Uint8Array): Promise<ReadSheet[]> {
  const entries = readZipDirectory(bytes);
  const text = async (name: string) => (entries.has(name) ? decoder.decode(await readEntry(bytes, entries.get(name)!)) : undefined);

  const workbook = await text('xl/workbook.xml');
  if (!workbook) throw new Error('not_a_workbook');
  const rels = await text('xl/_rels/workbook.xml.rels') ?? '';
  const targets = new Map<string, string>();
  for (const rel of rels.match(/<Relationship\b[^>]*>/g) ?? []) {
    const id = /\bId="([^"]+)"/.exec(rel)?.[1];
    const target = /\bTarget="([^"]+)"/.exec(rel)?.[1];
    if (id && target) targets.set(id, target.replace(/^\/?xl\//, '').replace(/^\//, ''));
  }
  const shared = sharedStrings(await text('xl/sharedStrings.xml'));

  const sheets: ReadSheet[] = [];
  for (const sheetTag of workbook.match(/<sheet\b[^>]*>/g) ?? []) {
    const name = unescapeXml(/\bname="([^"]*)"/.exec(sheetTag)?.[1] ?? '');
    const relId = /\br:id="([^"]+)"/.exec(sheetTag)?.[1];
    const target = relId ? targets.get(relId) : undefined;
    if (!target) continue;
    const xml = await text(`xl/${target}`);
    if (!xml) continue;
    sheets.push({ name, rows: parseSheet(xml, shared) });
  }
  if (!sheets.length) throw new Error('not_a_workbook');
  return sheets;
}
