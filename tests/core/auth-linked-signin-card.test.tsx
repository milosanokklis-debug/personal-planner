// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountCard } from "@/app/(app)/accounts/account-card";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
afterEach(cleanup);

describe("accounts card", () => {
  it("AC-2.7 linked Google account card says it can be used to sign in", () => {
    const { container } = render(
      <AccountCard
        account={{ id: "la1", kind: "google", label: "second@other.com", host: null, status: "active", last_sync_at: null, last_error: null, plannerHost: false, calendars: [] }}
      />,
    );
    expect(container.textContent).toContain("You can also sign in with this account.");
  });
});
