"use client";

/** Last-resort error screen: replaces the root layout, so it carries its own document and colours. */
/** No stylesheet is left here, so the button's states travel with it. */
const CSS = `
button { transition: background-color 150ms, transform 150ms; }
button:hover { background: #ffffff !important; }
button:active { transform: scale(0.97); }
button:focus-visible { outline: 2px solid #F5F2EA; outline-offset: 3px; }
@media (prefers-reduced-motion: reduce) { button { transition: none; } }
`;

export default function GlobalError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", background: "#0B0A08", color: "#F5F2EA", font: "400 16px/1.5 ui-sans-serif, system-ui, sans-serif" }}>
        <style>{CSS}</style>
        <main style={{ maxWidth: 480, padding: 24 }} role="alert">
          <h1 style={{ font: "600 32px/1.1 ui-sans-serif, system-ui, sans-serif", margin: 0 }}>JEBI did not load</h1>
          <p style={{ color: "#AEA696", margin: "12px 0 24px" }}>Something failed on our side. Nothing was signed and no funds moved.</p>
          <button
            type="button"
            onClick={() => retry()}
            style={{ height: 48, padding: "0 20px", border: 0, borderRadius: 12, background: "#F5F2EA", color: "#0B0A08", font: "500 16px/1 ui-sans-serif, system-ui, sans-serif", cursor: "pointer" }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
