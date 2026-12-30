import { lazy, Suspense } from 'react';
import { LoadingOrError } from './LoadingOrError';
import { RouteErrorBoundary } from './RouteErrorBoundary';
import { isAstraPath, isAudioPath, isEditPath, isTidesPath } from './appRouting';
import { ThemeProvider } from './theme/ThemeProvider';

const BirdingMap = lazy(() => import('./map/BirdingMap'));
const AstraPage = lazy(() => import('./calculations/astra/AstraPage'));
const TidesPage = lazy(() => import('./calculations/tides/TidesPage'));
const EditPage = lazy(() => import('./edit/EditPage'));
const AudioPage = lazy(() => import('./audio/AudioPage'));

export default function App() {
    return (
        <ThemeProvider>
            <RouteErrorBoundary>
                <Suspense fallback={<LoadingOrError />}>
                    {isAstraPath(window.location.pathname) ? <AstraPage />
                        : isTidesPath(window.location.pathname) ? <TidesPage />
                            : isEditPath(window.location.pathname) ? <EditPage />
                                : isAudioPath(window.location.pathname) ? <AudioPage />
                                    : <BirdingMap />}
                </Suspense>
            </RouteErrorBoundary>
        </ThemeProvider>
    );
}
