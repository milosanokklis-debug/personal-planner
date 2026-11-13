import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { csvToText, parseCsv, readXlsx, sheetToText } from "@/lib/documents/sheet";

const fx = (n: string) => readFileSync(join(__dirname, "fixtures", n), "utf8");

// --- tiny zip builder (deflateRaw entries) ---
function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}
type Entry = { name: string; data: Buffer; raw?: Buffer; size?: number };
function zip(entries: Entry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const comp = e.raw ?? deflateRawSync(e.data);
    const name = Buffer.from(e.name);
    const size = e.size ?? e.data.length;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc32(e.data), 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(size, 22);
    lh.writeUInt16LE(name.length, 26);
    const local = Buffer.concat([lh, name, comp]);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc32(e.data), 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(size, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([ch, name]));
    locals.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
const e = (name: string, xml: string): Entry => ({ name, data: Buffer.from(xml) });

const WORKBOOK = `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Goals" sheetId="1" r:id="rId1"/><sheet name="Extra" sheetId="2" r:id="rId2"/></sheets></workbook>`;
const RELS = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`;
const SST = `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4"><si><t>Task</t></si><si><t>Due</t></si><si><t>Count</t></si><si><t>Write essay</t></si></sst>`;
const STYLES = `<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`;
const SHEET1 = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" s="1"><v>46357</v></c><c r="C2"><v>42</v></c></row></sheetData></worksheet>`;
const SHEET2 = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>`;

function goodXlsx(): Buffer {
  return zip([
    e("xl/workbook.xml", WORKBOOK),
    e("xl/_rels/workbook.xml.rels", RELS),
    e("xl/sharedStrings.xml", SST),
    e("xl/styles.xml", STYLES),
    e("xl/worksheets/sheet1.xml", SHEET1),
    e("xl/worksheets/sheet2.xml", SHEET2),
  ]);
}

describe("parseCsv", () => {
  it("AC-1.1 handles quoted commas, embedded newlines, escaped quotes, CRLF and BOM", () => {
    expect(parseCsv(fx("sheet-quoted-bom.csv"))).toEqual([
      ["Task", "Note", "Due"],
      ["Write, edit", "x", "2026-12-01"],
      ['Multi\nline "q"', "y", ""],
    ]);
  });

  it("AC-1.1 sniffs a semicolon delimiter from the header line", () => {
    expect(parseCsv(fx("sheet-semicolon.csv"))).toEqual([["Task", "Due"], ["a", "2026-01-01"]]);
  });

  it("AC-1.1 sniffs a tab delimiter from the header line", () => {
    expect(parseCsv(fx("sheet-tab.csv"))).toEqual([["Task", "Due"], ["a", "2026-01-01"]]);
  });
});

describe("sheetToText", () => {
  it("AC-1.2 emits header context and one 'Header: value' line per row, skipping empty cells", () => {
    const text = csvToText(fx("sheet-basic.csv"), "Goals");
    expect(text).toContain("Goals");
    expect(text).toContain("Task, Due, Status");
    expect(text).toContain("Task: x; Due: 2026-12-01; Status: open");
    expect(text).toContain("Task: y; Status: done");
    expect(text).not.toContain("Due: ;");
    expect(text).not.toMatch(/Due:\s*(;|\n|$)/);
  });

  it("AC-1.2 sheetToText formats rows from parsed sheets", () => {
    const text = sheetToText([{ name: "S", rows: [["A", "B"], ["1", ""], ["", "2"]] }]);
    expect(text).toContain("A: 1");
    expect(text).toContain("B: 2");
    expect(text).not.toContain("B: ;");
  });

  it("AC-1.3 caps at 500 rows per sheet and says truncated", () => {
    const rows = [["Id"], ...Array.from({ length: 5000 }, (_, i) => [`row${i}`])];
    const text = sheetToText([{ name: "Big", rows }]);
    expect(text).toContain("Id: row499");
    expect(text).not.toContain("Id: row500;");
    expect(text).not.toMatch(/Id: row500\b/);
    expect(text).toMatch(/truncated/i);
  });

  it("AC-1.3 caps total output at 200k chars and says truncated", () => {
    const wide = "x".repeat(2000);
    const sheets = Array.from({ length: 3 }, (_, s) => ({
      name: `S${s}`,
      rows: [["C"], ...Array.from({ length: 500 }, () => [wide])],
    }));
    const text = sheetToText(sheets);
    expect(text.length).toBeGreaterThan(0);
    expect(text.length).toBeLessThanOrEqual(200_000);
    expect(text).toMatch(/truncated/i);
  });
});

describe("readXlsx", () => {
  it("AC-1.4 reads sheet names, shared strings, numbers and date-styled serials as YYYY-MM-DD", () => {
    const r = readXlsx(goodXlsx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sheets.map((s) => s.name)).toEqual(["Goals", "Extra"]);
    expect(r.sheets[0].rows).toEqual([["Task", "Due", "Count"], ["Write essay", "2026-12-01", "42"]]);
  });

  it("AC-1.4 reads at most 3 sheets", () => {
    const names = [1, 2, 3, 4, 5].map((i) => `<sheet name="S${i}" sheetId="${i}" r:id="rId${i}"/>`).join("");
    const wb = WORKBOOK.replace(/<sheets>.*<\/sheets>/, `<sheets>${names}</sheets>`);
    const rels = RELS.replace(/<Relationship [^>]*\/>/g, "") .replace("</Relationships>",
      [1, 2, 3, 4, 5].map((i) => `<Relationship Id="rId${i}" Type="x/worksheet" Target="worksheets/sheet${i}.xml"/>`).join("") + "</Relationships>");
    const buf = zip([
      e("xl/workbook.xml", wb),
      e("xl/_rels/workbook.xml.rels", rels),
      e("xl/sharedStrings.xml", SST),
      e("xl/styles.xml", STYLES),
      ...[1, 2, 3, 4, 5].map((i) => e(`xl/worksheets/sheet${i}.xml`, SHEET2)),
    ]);
    const r = readXlsx(buf);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.sheets).toHaveLength(3);
  });

  it("AC-1.4 returns an error result for a non-zip buffer without throwing", () => {
    const r = readXlsx(Buffer.from("this is not a zip file at all"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBeTruthy();
  });

  it("AC-1.4 returns an error result for a zip bomb (inflated > 20 MB)", () => {
    const big = Buffer.alloc(21 * 1024 * 1024, 0x20);
    const buf = zip([
      e("xl/workbook.xml", WORKBOOK),
      e("xl/_rels/workbook.xml.rels", RELS),
      { name: "xl/worksheets/sheet1.xml", data: big },
    ]);
    const r = readXlsx(buf);
    expect(r.ok).toBe(false);
  });

  it("AC-1.4 returns an error result for a corrupt entry without throwing", () => {
    const buf = zip([
      e("xl/workbook.xml", WORKBOOK),
      e("xl/_rels/workbook.xml.rels", RELS),
      e("xl/sharedStrings.xml", SST),
      { name: "xl/worksheets/sheet1.xml", data: Buffer.from(SHEET1), raw: Buffer.from([0xff, 0xff, 0xff, 0xff, 0x13, 0x37]) },
    ]);
    let r: ReturnType<typeof readXlsx> | undefined;
    expect(() => { r = readXlsx(buf); }).not.toThrow();
    expect(r?.ok).toBe(false);
  });
});
