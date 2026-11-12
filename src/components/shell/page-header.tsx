export function PageHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-5 md:px-8">
      <h1 className="text-title font-bold">{title}</h1>
      {children}
    </header>
  );
}

export function EmptyState({ name }: { name: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-16 text-center">
      <p className="text-lg font-semibold">Coming soon</p>
      <p className="text-muted">{name} is not available yet.</p>
    </div>
  );
}

export function ComingSoon({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <div className="p-4 md:p-8">
        <EmptyState name={title} />
      </div>
    </>
  );
}
