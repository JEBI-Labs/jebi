/** A numbered section of a guide page. */
export function Section({ n, id, title, children }: { n: number; id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="reveal grid gap-x-8 gap-y-3 py-10 md:grid-cols-[48px_minmax(0,1fr)]" style={{ boxShadow: "inset 0 1px 0 var(--line)" }}>
      <span className="step-num md:pt-2">{String(n).padStart(2, "0")}</span>
      <div className="min-w-0">
        <h2 id={`${id}-title`} className="h-section">{title}</h2>
        <div className="mt-4 flex flex-col gap-4 text-[16px] leading-6 text-text-muted">{children}</div>
      </div>
    </section>
  );
}
