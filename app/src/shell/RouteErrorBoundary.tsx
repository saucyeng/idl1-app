import { Component, type ReactNode } from "react";

import { describeRouteError } from "./routeErrorFallback";

/** Props for {@link RouteErrorBoundary}. */
export interface RouteErrorBoundaryProps {
  /** The route's display label (`routes/types.ts`'s `ROUTES[].label`),
   *  named in the fallback message so a user knows which tab failed. */
  routeLabel: string;
  /** The route's own subtree. */
  children: ReactNode;
}

/** Internal state: `null` while `children` renders normally, the caught
 *  throw once it hasn't. */
interface RouteErrorBoundaryState {
  thrown: { value: unknown } | null;
}

/**
 * Per-route error boundary. `shell/RouteHost.tsx` keeps every destination mounted and hides the inactive ones, and a
 * hidden route's effects still run, so without a boundary *per route* a throw in any of the four would unmount the
 * whole tree, nav bar included. A caught throw resets only that route, when it is shown again or on the fallback's
 * Retry.
 *
 * Catches render-phase throws and any throw surfacing during React's commit of an effect (`componentDidCatch`); it
 * cannot catch an unhandled rejection, which never reaches a render or commit phase (`GlobalErrorBanner.tsx` does).
 */
export class RouteErrorBoundary extends Component<RouteErrorBoundaryProps, RouteErrorBoundaryState> {
  state: RouteErrorBoundaryState = { thrown: null };

  static getDerivedStateFromError(error: unknown): RouteErrorBoundaryState {
    return { thrown: { value: error } };
  }

  componentDidCatch(error: unknown, info: { componentStack?: string | null }): void {
    // Logged, not shown — the fallback UI below is the one line a user
    // reads; the stack is for whoever reads the console/log file after.
    console.error(`[RouteErrorBoundary] ${this.props.routeLabel} threw:`, error, info.componentStack);
  }

  private handleRetry = (): void => {
    this.setState({ thrown: null });
  };

  render(): ReactNode {
    const { thrown } = this.state;
    if (thrown === null) {
      return this.props.children;
    }

    const described = describeRouteError(thrown.value);

    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center font-mono text-body-small">
        <p className="text-fg">{this.props.routeLabel} hit an error and could not render.</p>
        <p className="text-brand-accent">
          {described.name}: {described.message}
        </p>
        <button
          type="button"
          onClick={this.handleRetry}
          className="rounded-[var(--radius-structural)] border border-rule px-3 py-1 font-medium text-fg-dim hover:text-fg"
        >
          Retry
        </button>
      </div>
    );
  }
}
