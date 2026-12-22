import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import VoicePage from "@/app/(work-mode)/ops/voice/page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

describe("/ops/voice", () => {
  it("renders the hands-free screen, off, with the lane display", () => {
    const html = renderToStaticMarkup(<VoicePage />);
    expect(html).toMatch(/<input type="checkbox"[^>]*\/>\s*Hands-free</);
    expect(html).toContain("Hands-free off");
    expect(html).toContain('data-testid="voice-lane"');
    expect(html).toContain("Personal console");
  });
});
