import { isDate, type RawItem } from "./validate";

type Req = { type: string; label: string };
type Ms = { title: string; due: string };

const DAY = 86_400_000;
const toN = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY);
const toS = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
const cut = (s: string) => s.slice(0, 120);

function build(title: string, reqs: Req[], first: number, last: number): Ms[] {
  const of = (t: string) => reqs.filter((r) => r.type === t);
  const essays = of("essay");
  const titles = [
    ...of("letters").map((r) => `Request ${r.label}`),
    ...of("transcript").map((r) => `Get ${r.label}`),
    ...of("form").map((r) => `Complete ${r.label}`),
    ...of("other").map((r) => `Complete ${r.label}`),
    ...essays.map((r) => `Draft: ${r.label}`),
    ...essays.map((r) => `Final: ${r.label}`),
    `Submit ${title}`,
  ].map(cut);
  const n = titles.length;
  return titles.map((t, i) => ({
    title: t,
    due: toS(n === 1 ? last : first + Math.round((i * (last - first)) / (n - 1))),
  }));
}

export function withMilestones(item: RawItem, today: string): RawItem {
  if (item.kind !== "scholarship") return item;
  const p = item.payload as { title: string; deadline: string; requirements: Req[]; milestones?: Ms[]; flags?: unknown };
  if (p.deadline < today) {
    const flags = Array.isArray(p.flags) ? (p.flags as string[]) : [];
    return { ...item, payload: { ...p, flags: [...new Set([...flags, "deadline_passed"])] } };
  }
  const ok =
    p.milestones &&
    p.milestones.length > 0 &&
    p.milestones.every((m) => isDate(m.due) && m.due > today && m.due < p.deadline);
  if (ok) return item;
  const first = toN(today) + 1;
  const last = toN(p.deadline) - 1;
  if (last < first) return item;
  return { ...item, payload: { ...p, milestones: build(p.title, p.requirements, first, last) } };
}
