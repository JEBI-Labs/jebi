"use client";

/** Last-resort error screen: replaces the root layout, so it carries its own document and colours. */
export default function GlobalError({ unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", background: "#0B0A08", color: "#F5F2EA", font: "400 16px/1.5 ui-sans-serif, system-ui, sans-serif" }}>
        <main style={{ maxWidth: 480, padding: 24 }} role="alert">
          <h1 style={{ font: "600 32px/1.1 ui-sans-serif, system-ui, sans-serif", margin: 0 }}>JEBI did not load</h1>
          <p style={{ color: "#AEA696", margin: "12px 0 24px" }}>Something failed on our side. Nothing was signed and no funds moved.</p>
          <button
            type="button"
            onClick={() => unstable_retry()}
            style={{ height: 48, padding: "0 20px", border: 0, borderRadius: 12, background: "#F5F2EA", color: "#0B0A08", font: "500 16px/1 ui-sans-serif, system-ui, sans-serif", cursor: "pointer" }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
