import { describe, expect, it } from "vitest";
import { parseSpokenCommand, readMoreChunk, replyToSpeech } from "@/components/voice/spoken-text";

describe("replyToSpeech", () => {
  it("cleans markdown, code and links", () => {
    const body = "## Title\n**Done** with [the docs](https://x.io/a).\n```js\nconst a = 1;\n```";
    expect(replyToSpeech("work", body).text).toBe("Work console: Done with the docs.");
  });
  it("caps at 3 sentences and says more on screen", () => {
    const r = replyToSpeech("hub", "One. Two. Three. Four. Five.");
    expect(r).toEqual({ text: "Hub console: One. Two. Three. More on screen.", next: 3 });
  });
  it("prefers a non-empty spoken field without the more note", () => {
    expect(replyToSpeech("personal", "One. Two. Three. Four.", " Short version. ").text).toBe("Personal console: Short version.");
    expect(replyToSpeech("personal", "Body.", "").text).toBe("Personal console: Body.");
  });
});

describe("parseSpokenCommand", () => {
  it.each([["Repeat that.", "repeat"], ["stop talking", "stop"], ["Read more!", "more"], ["please repeat that now", null], ["hello", null]])("%s", (u, c) => {
    expect(parseSpokenCommand(u)).toBe(c);
  });
});

describe("readMoreChunk", () => {
  const body = "A. B. C. D. E. F. G.";
  it("walks the remaining sentences", () => {
    expect(readMoreChunk(body, 3)).toEqual({ text: "D. E. F. More on screen.", next: 6 });
    expect(readMoreChunk(body, 6)).toEqual({ text: "G.", next: 7 });
    expect(readMoreChunk(body, 7).text).toBe("Nothing more.");
  });
});
