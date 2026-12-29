import { beforeEach, expect, it, vi } from "vitest";

const reads: string[] = [];
vi.mock("@/lib/ops/hub", () => ({ withHub: async (read: (c: unknown) => unknown) => ({ ok: true, value: await read({}) }) }));
import { cached, clearKanban } from "@/lib/ops/kanban";
import { dropPmReads } from "@/lib/ops/pm-chat";

const read = (key: string) => cached(key, async () => { reads.push(key); }).value;
beforeEach(() => { clearKanban(); reads.length = 0; });

it("AC-5.5 a message drops the board's kept chat and the kept logs, and no other read", async () => {
  const keys = ["boards", "board:A", "chat:B", "chat:A", "pm-log:A::7", "pm-log:lane=work::7"];
  for (const k of keys) await read(k);
  dropPmReads("A");
  reads.length = 0;
  for (const k of keys) await read(k);
  expect(reads).toEqual(["chat:A", "pm-log:A::7", "pm-log:lane=work::7"]);
});
