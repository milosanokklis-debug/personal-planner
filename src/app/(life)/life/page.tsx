import Link from "next/link";

export default function LifePage() {
  return (
    <>
      <header className="flex items-center gap-4 border-b border-border px-6 py-4">
        <Link href="/" className="text-sm underline">Home</Link>
        <h1 className="text-lg font-semibold">Calendar &amp; productivity</h1>
        <nav aria-label="Life">
          <Link href="/life/calendar" className="text-sm underline">Calendar</Link>
        </nav>
      </header>
      <main id="main-content" tabIndex={-1} className="flex-1" />
    </>
  );
}
