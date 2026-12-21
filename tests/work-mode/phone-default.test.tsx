// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

import { PhoneDefault } from "@/components/work-mode/phone-default";

const width = (phone: boolean) => vi.stubGlobal("matchMedia", (q: string) => ({ matches: phone && q === "(max-width: 767px)", media: q, addEventListener() {}, removeEventListener() {} }));

beforeEach(() => {
  sessionStorage.clear();
  nav.replace.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("PhoneDefault", () => {
  it("on a phone, the first load of the session opens the Concierge once", () => {
    width(true);
    render(<PhoneDefault lane="hub" />);
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(nav.replace).toHaveBeenCalledWith("/ops/work-mode/concierge?lane=hub");
    cleanup();
    render(<PhoneDefault lane="hub" />);
    expect(nav.replace).toHaveBeenCalledTimes(1);
  });

  it("never on a desktop, nor with ?view=dashboard", () => {
    width(false);
    render(<PhoneDefault lane="work" />);
    cleanup();
    width(true);
    sessionStorage.clear();
    render(<PhoneDefault lane="work" skip />);
    expect(nav.replace).not.toHaveBeenCalled();
  });
});
