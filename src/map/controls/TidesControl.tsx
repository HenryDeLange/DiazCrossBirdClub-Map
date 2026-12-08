import { ExternalLink, WavesHorizontal } from 'lucide-react';
import { lazy, Suspense, useCallback, useRef, useState, type ReactNode } from 'react';
import { getTidesPathname } from '../../appRouting';
import { CopyToClipboardButton } from '../../calculations/components/CopyToClipboardButton';
import type { Coordinates } from '../../calculations/components/dateLocationUtils';
import { MapControlButton } from '../components/MapControlButton';
import { MapDrawer } from '../components/MapDrawer';
import drawerStyles from '../components/MapDrawer.module.css';
import styles from './TidesControl.module.css';
import { useMapCenter } from '../useMapCenter';

const TidesPage = lazy(() => import('../../calculations/tides/TidesPage'));

type TidesControlProps = {
    drawerHeight: number;
    onDrawerHeightChange: (height: number) => void;
    isOpen: boolean;
    onToggle: () => void;
    onClose: () => void;
    onBack?: () => void;
    coordinates: Coordinates | null;
    locationName?: string;
}

export function TidesControl({ drawerHeight, onDrawerHeightChange, isOpen, onToggle, onClose, onBack, coordinates, locationName }: Readonly<TidesControlProps>) {
    const copyTextRef = useRef<string | null>(null);
    const copyTextAvailableRef = useRef(false);
    const [hasCopyText, setHasCopyText] = useState(false);
    const [headerCenter, setHeaderCenter] = useState<ReactNode | null>(null);
    const handleCopyTextChange = useCallback((text: string | null) => {
        copyTextRef.current = text;
        const isAvailable = text !== null;
        if (copyTextAvailableRef.current !== isAvailable) {
            copyTextAvailableRef.current = isAvailable;
            setHasCopyText(isAvailable);
        }
    }, []);
    const mapCenter = useMapCenter();
    const initialCoordinates = coordinates ?? { latitude: mapCenter.lat, longitude: mapCenter.lng };
    const isLocationView = coordinates !== null;

    return (
        <>
            <MapControlButton
                groupClassName='tidesGroup'
                onClick={onToggle}
                title='Tide Times'
            >
                <WavesHorizontal />
            </MapControlButton>
            <MapDrawer
                isOpen={isOpen}
                onClose={onClose}
                onBack={onBack}
                backLabel={locationName}
                title='TIDES'
                topbarAction={!isLocationView && (
                    <a href={getTidesPathname()} target='_blank' rel='noreferrer' aria-label='Open tide guide in a new tab' title='Open tide guide in a new tab'><ExternalLink size={18} /></a>
                )}
                headerCenter={headerCenter}
                headerAction={!isLocationView && (
                    <div className={styles.headerActions}>
                        <CopyToClipboardButton text={null} textRef={copyTextRef} enabled={hasCopyText} className={`drawer-header-action ${styles.headerAction}`} copyLabel='Copy current, next, and following tide details' copiedLabel='Tide details copied' failedLabel='Could not copy tide details' />
                    </div>
                )}
                height={drawerHeight}
                onHeightChange={onDrawerHeightChange}
                maxHeight='calc(100dvh - 1rem)'
                showMapCenterMarker={!isLocationView}
            >
                <Suspense fallback={<div className={drawerStyles.empty} role='status'>Loading tide guide...</div>}>
                    <TidesPage key={`${initialCoordinates.latitude}:${initialCoordinates.longitude}`} embedded initialCoordinates={initialCoordinates} onCopyTextChange={handleCopyTextChange} onHeaderControlsChange={setHeaderCenter} />
                </Suspense>
            </MapDrawer>
        </>
    );
}