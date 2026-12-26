import type { ReactNode } from "react";

/** One dim mono placeholder sentence, centred in a panel that has nothing to show. */
export function ColumnPlaceholder({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center p-4 text-center font-mono text-body-small text-fg-faint">
      {children}
    </div>
  );
}
