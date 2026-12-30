import { memo } from 'react';
import { useMapEvents } from 'react-leaflet';
import { clampMapCenter, safeSetJson } from './safeStorage';

export const MapEvents = memo(function MapEvents() {
    useMapEvents({
        moveend: (e) => {
            const center = e.target.getCenter();
            safeSetJson('mapCenter', clampMapCenter({ lat: center.lat, lng: center.lng }));
        },
        zoomend: (e) => {
            safeSetJson('mapZoom', e.target.getZoom());
        },
    });
    return null;
});
