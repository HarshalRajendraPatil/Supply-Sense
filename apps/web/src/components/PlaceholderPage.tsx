export function PlaceholderPage({ title, phase }: { title: string; phase: string }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
      <h2 className="text-base font-semibold text-slate-900">{title}</h2>
      <p className="mt-2 text-sm text-slate-600">
        Skeleton route reserved for <span className="font-medium text-slate-800">{phase}</span>.
      </p>
    </section>
  );
}
