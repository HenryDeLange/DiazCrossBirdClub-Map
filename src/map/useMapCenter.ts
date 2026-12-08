import { useEffect, useState } from 'react';
import { useMap } from 'react-leaflet';

export function useMapCenter() {
    const map = useMap();
    const [center, setCenter] = useState(() => map.getCenter());

    useEffect(() => {
        const updateCenter = () => setCenter(map.getCenter());
        map.on('moveend', updateCenter);

        return () => {
            map.off('moveend', updateCenter);
        };
    }, [map]);

    return center;
}
