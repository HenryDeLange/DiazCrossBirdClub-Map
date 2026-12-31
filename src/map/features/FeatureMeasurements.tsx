import type { Feature, Geometry } from 'geojson';
import { useEffect, useState } from 'react';
import { formatFeatureMeasurements, getFeatureMeasurements } from './geometryMeasurements';
import styles from './FeatureMeasurements.module.css';

type MeasurementsState = {
    feature: Feature<Geometry | null>;
    text: string | null;
    pending: boolean;
};

export function FeatureMeasurements({ feature }: Readonly<{ feature: Feature<Geometry | null> }>) {
    const [state, setState] = useState<MeasurementsState>({ feature, text: null, pending: true });

    useEffect(() => {
        let cancelled = false;
        getFeatureMeasurements(feature).then((measurements) => {
            if (!cancelled) {
                setState({ feature, text: formatFeatureMeasurements(measurements), pending: false });
            }
        });
        return () => {
            cancelled = true;
        };
    }, [feature]);

    // Treat a different feature as still pending until its result arrives.
    if (state.feature !== feature) {
        return <span className={styles.measurements} aria-hidden='true'>…</span>;
    }
    if (!state.pending && !state.text) {
        return null;
    }

    return <span className={styles.measurements} aria-hidden='true'>{state.pending ? '…' : state.text}</span>;
}
