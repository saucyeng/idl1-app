import { AppStateProvider } from "./state/AppState";
import AppShell from "./shell/AppShell";
import DataRootGate from "./shell/DataRootGate";

/** The app. The gate is outermost: while the library folder is missing no
 *  screen may mount, or each would show an empty library over a real one that
 *  is only offline. */
export default function App() {
  return (
    <DataRootGate>
      <AppStateProvider>
        <AppShell />
      </AppStateProvider>
    </DataRootGate>
  );
}
