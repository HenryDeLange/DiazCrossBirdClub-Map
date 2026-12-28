import type { LocationEvent } from 'leaflet';
import { useEffect, useState, type ReactNode } from 'react';
import { useMap } from 'react-leaflet';
import { UserLocationContext, type UserLocation } from './userLocationContext';

/**
 * Tracks the locate control's current fix. The value is set on every
 * `locationfound` while the control is active (watch mode) and cleared when
 * it is (re)activated or deactivated, so consumers only see a position while
 * tracking is actually on.
 */
export function UserLocationProvider({ children }: Readonly<{ children: ReactNode }>) {
    const map = useMap();
    const [userLocation, setUserLocation] = useState<UserLocation | null>(null);

    useEffect(() => {
        const handleLocationFound = (event: LocationEvent) => {
            setUserLocation({ latitude: event.latlng.lat, longitude: event.latlng.lng });
        };
        const clearUserLocation = () => setUserLocation(null);

        map.on('locateactivate', clearUserLocation);
        map.on('locatedeactivate', clearUserLocation);
        map.on('locationfound', handleLocationFound);

        return () => {
            map.off('locateactivate', clearUserLocation);
            map.off('locatedeactivate', clearUserLocation);
            map.off('locationfound', handleLocationFound);
        };
    }, [map]);

    return <UserLocationContext.Provider value={userLocation}>{children}</UserLocationContext.Provider>;
}
