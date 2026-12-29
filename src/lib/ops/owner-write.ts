import { HubError } from "@ops-hub/client";
import { json } from "@/lib/auth/origin";
import { hubFailureResponse, withHub, type PersonClient } from "./hub";

const REFUSALS = [400, 404, 409, 422];

/**
 * A write only the owner may do, and the route's answer. A refusal comes with the hub's own words in `detail`, unlike
 * hubFailureResponse, which hides them. Server only.
 */
export async function ownerWrite<T>(req: Request, write: (c: PersonClient) => Promise<T>, status = 200): Promise<Response> {
  const r = await withHub(async (c) => {
    try {
      return { value: await write(c) };
    } catch (e) {
      // The hub's own 403; withHub reads any other one as Access refusing the planner.
      if (e instanceof HubError && e.status === 403 && e.error === "forbidden") return { refused: e.detail };
      throw e;
    }
  }, { ownerFrom: req });
  if (r.ok) return "refused" in r.value ? json({ error: "owner_only", detail: r.value.refused }, 403) : json(r.value.value, status);
  if (r.reason === "hub_error" && REFUSALS.includes(r.status)) return json({ error: r.error, detail: r.detail }, r.status);
  return hubFailureResponse(r);
}
