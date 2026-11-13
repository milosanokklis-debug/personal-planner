import { describe, expect, it } from "vitest";
import { parseDocId } from "@/components/documents/parse-doc-id";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz_-0123456789";

describe("paste link parses Google Sheets links", () => {
  it("valid sheet link returns the file id", () => {
    expect(parseDocId(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`)).toBe(ID);
  });
  it("doc link still works", () => {
    expect(parseDocId(`https://docs.google.com/document/d/${ID}/edit?usp=sharing`)).toBe(ID);
  });
  it("http sheet link is rejected", () => {
    expect(parseDocId(`http://docs.google.com/spreadsheets/d/${ID}/edit`)).toBeNull();
  });
  it("sheet link on the wrong host is rejected", () => {
    expect(parseDocId(`https://example.com/spreadsheets/d/${ID}/edit`)).toBeNull();
    expect(parseDocId(`https://docs.google.com.evil.com/spreadsheets/d/${ID}/edit`)).toBeNull();
  });
  it("sheet link with a bad id is rejected", () => {
    expect(parseDocId("https://docs.google.com/spreadsheets/d/short/edit")).toBeNull();
    expect(parseDocId("https://docs.google.com/spreadsheets/d/bad$id$chars!!/edit")).toBeNull();
  });
  it("drive.google.com links are rejected", () => {
    expect(parseDocId(`https://drive.google.com/file/d/${ID}/view`)).toBeNull();
    expect(parseDocId(`https://drive.google.com/spreadsheets/d/${ID}/edit`)).toBeNull();
  });
});
