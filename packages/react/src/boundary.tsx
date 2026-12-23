import { captureException, type CaptureContext } from "@tracova/core";
import { Component, type ErrorInfo, type ReactNode } from "react";

export interface FallbackProps {
  error: unknown;
  /** Show it to the user, so that support can find the event. */
  eventId: string;
  /** Renders the children again. */
  reset: () => void;
}

export interface ErrorBoundaryProps {
  children?: ReactNode;
  /** Shown instead of the children after an error; nothing by default. */
  fallback?: ReactNode | ((props: FallbackProps) => ReactNode);
  onError?: (error: unknown, eventId: string) => void;
  /** Added to the event, e.g. { tags: { area: "checkout" } }. */
  context?: CaptureContext;
}

interface State {
  failed: boolean;
  error: unknown;
  eventId: string;
}

const clean: State = { failed: false, error: undefined, eventId: "" };

/** Reports errors thrown while rendering its children. React does not pass
 * it errors from event handlers and promises; init() catches those. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
  override state: State = clean;

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { failed: true, error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    const { context, onError } = this.props;
    const eventId = captureException(error, {
      ...context,
      mechanism: { type: "react.error_boundary", handled: true },
      contexts: { ...context?.contexts, react: { component_stack: info.componentStack } },
    });
    this.setState({ eventId });
    onError?.(error, eventId);
  }

  private readonly reset = (): void => this.setState(clean);

  override render(): ReactNode {
    const { failed, error, eventId } = this.state;
    const { children, fallback } = this.props;
    if (!failed) return children;
    return typeof fallback === "function" ? fallback({ error, eventId, reset: this.reset }) : (fallback ?? null);
  }
}
