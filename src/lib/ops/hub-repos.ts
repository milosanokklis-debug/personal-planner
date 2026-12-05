import type { HubRepos } from "@ops-hub/client";
import { withHub } from "./hub";

/** The hub lane's repo allowlist, `/v1/settings/hub-repos` (hub contract v3.38, person only). */
const PATH = "/settings/hub-repos";

export const loadHubRepos = () => withHub((_c, send) => send<HubRepos>("GET", PATH));

/** Appends `repo` and PATCHes the whole list (the hub replaces it); a repo already on it (any case) is not sent again. */
export const addHubRepo = (repo: string, ownerFrom: Request) =>
  withHub(async (_c, send) => {
    const have = await send<HubRepos>("GET", PATH);
    const r = repo.trim();
    if (have.repos.some((x) => x.toLowerCase() === r.toLowerCase())) return have;
    return send<HubRepos>("PATCH", PATH, { repos: [...have.repos, r] });
  }, { ownerFrom });
