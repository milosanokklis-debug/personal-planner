// Spreadsheet reader: CSV and minimal xlsx (node:zlib only) reduced to one text block for the extractor.
import { inflateRawSync } from "node:zlib";

export type Sheet = { name: string; rows: string[][] };

const MAX_ROWS = 500;
const MAX_CHARS = 200_000;
const MAX_SHEETS = 3;
const MAX_INFLATED = 20 * 1024 * 1024;

export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  let delim = ",";
  let best = -1;
  for (const d of [",", ";", "\t"]) {
    let n = 0;
    let inQ = false;
    for (const ch of firstLine) {
      if (ch === '"') inQ = !inQ;
      else if (ch === d && !inQ) n++;
    }
    if (n > best) {
      best = n;
      delim = d;
    }
  }
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQ = false;
  let touched = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQ = false;
      } else field += ch;
    } else if (ch === '"') {
      inQ = true;
      touched = true;
    } else if (ch === delim) {
      row.push(field);
      field = "";
      touched = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      touched = false;
    } else {
      field += ch;
      touched = true;
    }
  }
  if (touched || field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function sheetToText(sheets: Sheet[]): string {
  const budget = MAX_CHARS - 200; // room for the truncation note
  const out: string[] = [];
  let used = 0;
  let truncated = false;
  const push = (line: string): boolean => {
    if (used + line.length + 1 > budget) {
      truncated = true;
      return false;
    }
    out.push(line);
    used += line.length + 1;
    return true;
  };
  outer: for (const sheet of sheets) {
    if (!push(`## ${sheet.name}`)) break;
    const [header = [], ...data] = sheet.rows;
    const names = header.map((h, i) => h.trim() || `Column ${i + 1}`);
    if (!push(names.join(", "))) break;
    const shown = data.slice(0, MAX_ROWS);
    if (data.length > MAX_ROWS) truncated = true;
    for (const r of shown) {
      const parts: string[] = [];
      r.forEach((c, i) => {
        const v = c.trim();
        if (v) parts.push(`${names[i] ?? `Column ${i + 1}`}: ${v}`);
      });
      if (parts.length && !push(parts.join("; "))) break outer;
    }
  }
  if (truncated) out.push(`(truncated: at most ${MAX_ROWS} rows per sheet and ${MAX_CHARS} characters are shown)`);
  return out.join("\n");
}

export function csvToText(text: string, name = "Sheet"): string {
  return sheetToText([{ name, rows: parseCsv(text) }]);
}

// ---- xlsx ----

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

function textOf(xml: string): string {
  let s = "";
  for (const m of xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) s += m[1];
  return unescapeXml(s);
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag);
  return m ? unescapeXml(m[1]) : undefined;
}

function readZip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip file");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map<string, Buffer>();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("bad zip directory");
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(name)) continue;
    total += usize;
    if (usize > MAX_INFLATED || total > MAX_INFLATED) throw new Error("zip too large when inflated");
    if (buf.readUInt32LE(off) !== 0x04034b50) throw new Error("bad zip entry");
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(start, start + csize);
    if (method === 0) files.set(name, Buffer.from(raw));
    else if (method === 8) files.set(name, inflateRawSync(raw, { maxOutputLength: MAX_INFLATED }));
    else throw new Error("unsupported zip compression");
  }
  return files;
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/[^A-Za-z]/g, "").toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

function isDateFormat(id: number, custom: Map<number, string>): boolean {
  if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return true;
  const code = custom.get(id);
  if (!code) return false;
  return /[dmyhs]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ""));
}

function serialToDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return null;
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);
}

function readSheetXml(xml: string, shared: string[], dateStyles: Set<number>): string[][] {
  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = [];
    for (const cm of (rm[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = cm[1];
      const body = cm[2] ?? "";
      const t = attr(tag, "t");
      const ref = attr(tag, "r");
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let val = "";
      if (t === "s") val = shared[Number(v)] ?? "";
      else if (t === "inlineStr") val = textOf(body);
      else if (t === "b") val = v === "1" ? "TRUE" : "FALSE";
      else if (t === "e") val = "";
      else if (v !== undefined) {
        val = unescapeXml(v);
        const s = Number(attr(tag, "s"));
        if (t !== "str" && dateStyles.has(s)) val = serialToDate(Number(val)) ?? val;
      }
      const idx = ref ? colIndex(ref) : row.length;
      while (row.length < idx) row.push("");
      row[idx] = val;
    }
    rows.push(row);
  }
  return rows;
}

export function readXlsx(buf: Buffer): { ok: true; sheets: Sheet[] } | { ok: false; error: string } {
  try {
    const files = readZip(buf);
    const str = (n: string) => files.get(n)?.toString("utf8");
    const wb = str("xl/workbook.xml");
    if (!wb) return { ok: false, error: "not an xlsx workbook" };
    const rels = new Map<string, string>();
    for (const m of (str("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\b[^>]*>/g)) {
      const id = attr(m[0], "Id");
      const target = attr(m[0], "Target");
      if (id && target) rels.set(id, target);
    }
    const shared: string[] = [];
    for (const m of (str("xl/sharedStrings.xml") ?? "").matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) shared.push(textOf(m[1] ?? ""));
    const styles = str("xl/styles.xml") ?? "";
    const custom = new Map<number, string>();
    for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) {
      const id = Number(attr(m[0], "numFmtId"));
      const code = attr(m[0], "formatCode");
      if (code) custom.set(id, code);
    }
    const dateStyles = new Set<number>();
    const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "";
    [...xfs.matchAll(/<xf\b[^>]*>/g)].forEach((m, i) => {
      if (isDateFormat(Number(attr(m[0], "numFmtId")), custom)) dateStyles.add(i);
    });
    const sheets: Sheet[] = [];
    for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
      if (sheets.length >= MAX_SHEETS) break;
      const name = attr(m[0], "name") ?? `Sheet${sheets.length + 1}`;
      const target = rels.get(attr(m[0], "r:id") ?? "");
      if (!target) continue;
      const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
      const xml = str(path);
      if (xml === undefined) continue;
      sheets.push({ name, rows: readSheetXml(xml, shared, dateStyles) });
    }
    if (!sheets.length) return { ok: false, error: "no readable sheets" };
    return { ok: true, sheets };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "unreadable xlsx" };
  }
}
