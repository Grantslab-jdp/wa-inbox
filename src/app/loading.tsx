// Shown straight away when going back to the inbox, while the list loads.
export default function Loading() {
  return (
    <div className="min-h-dvh max-w-2xl mx-auto" aria-busy="true" aria-label="Loading inbox">
      <div className="h-14 px-4 flex items-center border-b border-line pt-[env(safe-area-inset-top)] box-content">
        <span className="text-lg font-semibold">Inbox</span>
      </div>
      <ul className="divide-y divide-line">
        {Array.from({ length: 8 }, (_, i) => (
          <li key={i} className="flex items-center gap-3 px-4 py-3">
            <span className="w-11 h-11 rounded-full bg-panel animate-pulse shrink-0" />
            <span className="flex-1 space-y-2">
              <span className="block h-3.5 w-1/3 rounded bg-panel animate-pulse" />
              <span className="block h-3 w-2/3 rounded bg-panel animate-pulse" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
