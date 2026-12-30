import { Component, type ErrorInfo, type ReactNode } from 'react';
import { LoadingOrError } from './LoadingOrError';

type RouteErrorBoundaryProps = {
    children: ReactNode;
}

type RouteErrorBoundaryState = {
    error: Error | null;
}

export class RouteErrorBoundary extends Component<RouteErrorBoundaryProps, RouteErrorBoundaryState> {
    state: RouteErrorBoundaryState = { error: null };

    static getDerivedStateFromError(error: Error): RouteErrorBoundaryState {
        return { error };
    }

    componentDidCatch(error: Error, info: ErrorInfo): void {
        console.error('A lazy application route failed to load.', error, info.componentStack);
    }

    render(): ReactNode {
        if (this.state.error) {
            return <LoadingOrError error={this.state.error} onRetry={() => window.location.reload()} />;
        }

        return this.props.children;
    }
}
