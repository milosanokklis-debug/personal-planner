import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readXlsx } from "@/lib/documents/sheet";

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}
type Entry = { name: string; data: Buffer };
function zip(entries: Entry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const comp = deflateRawSync(e.data);
    const name = Buffer.from(e.name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc32(e.data), 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    const local = Buffer.concat([lh, name, comp]);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc32(e.data), 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(e.data.length, 24);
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

const wbXml = (pr = "") =>
  `<workbook xmlns:r="x">${pr}<sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`;
const RELS = `<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
const STYLES = `<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`;
const build = (sheetXml: string, pr = "") =>
  zip([
    e("xl/workbook.xml", wbXml(pr)),
    e("xl/_rels/workbook.xml.rels", RELS),
    e("xl/styles.xml", STYLES),
    e("xl/worksheets/sheet1.xml", sheetXml),
  ]);
const sheetWith = (rows: string) => `<worksheet><sheetData>${rows}</sheetData></worksheet>`;

describe("readXlsx hardening", () => {
  it("1900 vs 1904 date system: same serial gives dates 1462 days apart", () => {
    const rows = sheetWith(`<row r="1"><c r="A1" s="1"><v>46357</v></c></row>`);
    const a = readXlsx(build(rows));
    const b = readXlsx(build(rows, `<workbookPr date1904="1"/>`));
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.sheets[0].rows[0][0]).toBe("2026-12-01");
    expect(b.sheets[0].rows[0][0]).toBe("2030-12-02");
  });

  it("returns an error result for a zip bomb without throwing", () => {
    const big = Buffer.alloc(25 * 1024 * 1024, 0x20);
    const buf = zip([e("xl/workbook.xml", wbXml()), e("xl/_rels/workbook.xml.rels", RELS), { name: "xl/worksheets/sheet1.xml", data: big }]);
    expect(buf.length).toBeLessThan(5 * 1024 * 1024);
    let r: ReturnType<typeof readXlsx> | undefined;
    expect(() => { r = readXlsx(buf); }).not.toThrow();
    expect(r?.ok).toBe(false);
  }, 30_000); // inflating 25 MB takes ~5 s on a loaded CI runner

  it("does not hang on unclosed XML tags", () => {
    const cases = [
      `<worksheet><sheetData>${'<row r="1"><c r="A1"'.repeat(50_000)}`,
      `<worksheet><sheetData>${'<row r="1">'.repeat(100_000)}`,
      `<worksheet><sheetData><row r="1">${'<c r="A1" t="s"><v>1</v>'.repeat(100_000)}`,
    ];
    for (const xml of cases) {
      const buf = build(xml);
      const t = Date.now();
      const r = readXlsx(buf);
      expect(Date.now() - t).toBeLessThan(2000);
      expect(r.ok).toBe(true); // sheet is found; unclosed elements simply yield no rows
      if (r.ok) expect(r.sheets[0].rows).toEqual([]);
    }
  });

  it("bounds total padded cells for many wide rows", () => {
    const row = `<row><c r="XFD1"><v>1</v></c></row>`;
    const buf = build(sheetWith(row.repeat(10_000)));
    expect(buf.length).toBeLessThan(5 * 1024 * 1024);
    const t = Date.now();
    const r = readXlsx(buf);
    expect(Date.now() - t).toBeLessThan(2000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/too many cells/i);
  });

  it("bounds rows for huge column references", () => {
    const r = readXlsx(build(sheetWith(`<row r="1048576"><c r="XFD1048576"><v>1</v></c><c r="ZZZZZZZZ1"><v>2</v></c></row>`)));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sheets[0].rows[0].length).toBeLessThanOrEqual(16384);
    const far = readXlsx(build(sheetWith(`<row r="1"><c r="ZZZZZZZZ1"><v>1</v></c></row>`)));
    expect(far.ok).toBe(true);
    if (far.ok) expect(far.sheets[0].rows[0]).toEqual([]);
  });

  it("rejects input over 5 MB", () => {
    const r = readXlsx(Buffer.alloc(5 * 1024 * 1024 + 1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/too large/i);
  });

  it("returns an error result for a non-zip buffer", () => {
    const r = readXlsx(Buffer.from("definitely not a zip"));
    expect(r.ok).toBe(false);
  });

  it("parses a real xlsx fixture", () => {
    const r = readXlsx(readFileSync(join(__dirname, "fixtures", "sheet-real.xlsx")));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.sheets.map((s) => s.name)).toEqual(["Plan", "Notes"]);
    expect(r.sheets[0].rows).toEqual([["Goal", "Deadline", "Hours"], ["Finish thesis & submit", "2026-12-01", "12.5"]]);
    expect(r.sheets[1].rows).toEqual([["Remember"]]);
  });
});
