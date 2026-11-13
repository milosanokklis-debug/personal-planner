// RED-phase stub; replaced in GREEN.
export type Sheet = { name: string; rows: string[][] };
export function parseCsv(_text: string): string[][] { return []; }
export function sheetToText(_sheets: Sheet[]): string { return ""; }
export function csvToText(_text: string, _name?: string): string { return ""; }
export function readXlsx(_buf: Buffer): { ok: true; sheets: Sheet[] } | { ok: false; error: string } {
  return { ok: true, sheets: [] };
}
