import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import VoicePage from "@/app/(work-mode)/ops/voice/page";

describe("/ops/voice placeholder", () => {
  it("shows a Voice heading", () => {
    expect(renderToStaticMarkup(<VoicePage />)).toMatch(/<h1[^>]*>Voice<\/h1>/);
  });
});
