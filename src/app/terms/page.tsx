import type { Metadata } from "next";

export const metadata: Metadata = { title: "Terms of Service" };
// Read SUPPORT_EMAIL per request, not frozen at build time.
export const dynamic = "force-dynamic";

export default function TermsPage() {
  const contact = process.env.SUPPORT_EMAIL || null;
  const who = contact ? (
    <a href={`mailto:${contact}`} className="underline underline-offset-4">
      {contact}
    </a>
  ) : (
    "the owner of this server"
  );

  return (
    <main className="min-h-dvh bg-canvas px-4 py-10 sm:py-16">
      <article className="mx-auto flex max-w-prose flex-col gap-6 leading-relaxed">
        <a href="/login" className="text-sm text-muted-foreground underline underline-offset-4">
          Back to sign in
        </a>
        <h1 className="text-2xl font-semibold">Terms of Service</h1>

        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">Personal use</h2>
          <p>
            Golem Planner is a personal planning app run by a single owner on their own server. Use it only for your own
            planning, and only if the owner has allowed your account.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">No warranty</h2>
          <p>
            The app is provided as is, without warranty of any kind. It may have bugs, be unavailable, or lose data.
            Check anything important yourself.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">Changes</h2>
          <p>The owner may change these terms at any time. Continuing to use the app means you accept the changes.</p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">Contact</h2>
          <p>Questions about these terms: contact {who}.</p>
        </section>
      </article>
    </main>
  );
}
