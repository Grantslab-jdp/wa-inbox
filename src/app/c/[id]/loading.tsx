// Shown the instant a chat is tapped, while the server fetches it, so the tap never feels ignored.
export default function Loading() {
  return (
    <div className="h-dvh flex flex-col max-w-2xl mx-auto" aria-busy="true" aria-label="Opening chat">
      <header className="shrink-0 border-b border-line pt-[env(safe-area-inset-top)]">
        <div className="flex items-center gap-3 px-4 h-14">
          <span className="w-9 h-9 rounded-full bg-panel animate-pulse" />
          <span className="h-4 w-40 rounded bg-panel animate-pulse" />
        </div>
      </header>
      <main className="flex-1 px-3 py-4 space-y-3">
        {[60, 45, 70, 35, 55].map((w, i) => (
          <div key={i} className={`flex ${i % 2 ? "justify-end" : "justify-start"}`}>
            <div className="h-10 rounded-2xl bg-panel animate-pulse" style={{ width: `${w}%` }} />
          </div>
        ))}
      </main>
    </div>
  );
}
