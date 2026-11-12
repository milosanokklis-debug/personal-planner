import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy Policy" };
// Read SUPPORT_EMAIL per request, not frozen at build time.
export const dynamic = "force-dynamic";

export default function PrivacyPage() {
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
        <h1 className="text-2xl font-semibold">Privacy Policy</h1>
        <p>
          Golem Planner is a personal planning app run by a single owner on their own server. This page explains what it
          accesses and what happens to that data.
        </p>

        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">What the app accesses</h2>
          <ul className="flex list-disc flex-col gap-1 pl-5">
            <li>
              Gmail: read-only access (the gmail.readonly scope), used to find things that belong in your plans. The app
              never sends, deletes or changes email.
            </li>
            <li>
              Google Calendar: the app reads your events. It writes only to its own calendar named &ldquo;Planner&rdquo;
              and never changes your other calendars.
            </li>
            <li>Canvas and ICS feed URLs you add, which the app fetches to show your assignments and events.</li>
          </ul>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">Where your data lives</h2>
          <p>
            Your data is stored on the owner&rsquo;s server, in a SQLite database. Your data is never sold, and never
            shared with anyone except Anthropic for the assistant feature described below. The app has no ads and no
            analytics. OAuth tokens are encrypted at rest with AES-256-GCM.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">AI assistant</h2>
          <p>
            When the owner uses the planner&rsquo;s assistant, the relevant email and calendar details (such as email
            subjects, senders and calendar events) are sent to Anthropic&rsquo;s Claude to produce plans. This happens
            only when the assistant is run, and these details are not sent to anyone else.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">Revoking access and deleting data</h2>
          <p>
            You can revoke access at any time in your Google Account under Security, then Third-party access. You can
            also remove the account on the app&rsquo;s Accounts page. To have your data deleted, ask {who}.
          </p>
        </section>

        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">Google API Services User Data Policy</h2>
          <p>
            Use of information received from Google APIs follows the{" "}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              className="underline underline-offset-4"
            >
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements. Google data is used only to provide the planner&rsquo;s
            user-facing features, not for ads, and is not sold.
          </p>
        </section>
      </article>
    </main>
  );
}
