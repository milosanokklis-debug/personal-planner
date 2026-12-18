import Link from "next/link";

export function DoorCard({ href, title, summary }: { href: string; title: string; summary: string }) {
  return (
    <Link href={href} className="block rounded-lg border border-border bg-sidebar p-6 hover:border-foreground focus-visible:outline-2 focus-visible:outline-ring">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="mt-2 text-sm text-muted-foreground">{summary}</p>
    </Link>
  );
}
