import { Locate, LocateFixed, MapPin } from 'lucide-react';
import { memo, useId, type KeyboardEvent } from 'react';
import styles from './DateLocationInputs.module.css';
import type { DateLocationInputsProps } from './dateLocationInputTypes';
import type { Coordinates } from './dateLocationUtils';
import { useCoordinateInputs } from './useCoordinateInputs';

type CoordinateInputsProps = Pick<DateLocationInputsProps, 'dateValue' | 'coordinates' | 'onCoordinatesChange' | 'locationView' | 'requestLocationOnMount' | 'onInputValidityChange'> & {
    coordinatePrecision: number;
}

export const CoordinateInputs = memo(function CoordinateInputs({ dateValue, coordinates, onCoordinatesChange, coordinatePrecision, locationView = false, requestLocationOnMount = false, onInputValidityChange }: Readonly<CoordinateInputsProps>) {
    const { latitudeInput, longitudeInput, latitudeError, longitudeError, locationStatus, handleCoordinateInput, normalizeCoordinateInput, handleCoordinateFocus, handleCoordinateBlur, requestCurrentLocation } = useCoordinateInputs({
        dateValue,
        coordinates,
        onCoordinatesChange,
        coordinatePrecision,
        requestLocationOnMount,
        onInputValidityChange
    });
    const instanceId = useId();
    const latitudeErrorId = `${instanceId}-latitude-error`;
    const longitudeErrorId = `${instanceId}-longitude-error`;

    return (
        <div className={`${styles.fieldSection} ${styles.locationBlock}`}>
            <div className={styles.sectionLabel} title='Location'>
                <MapPin size={18} aria-hidden='true' />
                <span className={styles.visuallyHidden}>Location</span>
            </div>
            <div className={`${styles.coordinateControls} ${locationView ? styles.coordinateControlsReadonly : ''}`}>
                <label>
                    <span className={styles.coordinateInputWrap}>
                        <span className={styles.hemisphereIndicator} aria-hidden='true'>{getHemisphere(latitudeInput, 'latitude')}</span>
                        <input className={styles.coordinateInput} aria-label='Latitude' aria-invalid={latitudeError !== null} aria-describedby={latitudeError ? latitudeErrorId : undefined} inputMode='decimal' min='-90' max='90' pattern='-?[0-9]*[.]?[0-9]*' value={latitudeInput} readOnly={locationView} onChange={(event) => handleCoordinateInput('latitude', event.target.value)} onFocus={() => handleCoordinateFocus('latitude')} onBlur={() => { handleCoordinateBlur('latitude'); normalizeCoordinateInput('latitude'); }} onKeyDown={handleDecimalKeyDown} />
                    </span>
                </label>
                <label>
                    <span className={styles.coordinateInputWrap}>
                        <span className={styles.hemisphereIndicator} aria-hidden='true'>{getHemisphere(longitudeInput, 'longitude')}</span>
                        <input className={styles.coordinateInput} aria-label='Longitude' aria-invalid={longitudeError !== null} aria-describedby={longitudeError ? longitudeErrorId : undefined} inputMode='decimal' min='-180' max='180' pattern='-?[0-9]*[.]?[0-9]*' value={longitudeInput} readOnly={locationView} onChange={(event) => handleCoordinateInput('longitude', event.target.value)} onFocus={() => handleCoordinateFocus('longitude')} onBlur={() => { handleCoordinateBlur('longitude'); normalizeCoordinateInput('longitude'); }} onKeyDown={handleDecimalKeyDown} />
                    </span>
                </label>
                {!locationView && <button type='button' className={`${styles.ghostButton} ${locationStatus === 'loading' ? styles.loading : ''} ${locationStatus === 'success' ? styles.success : ''} ${locationStatus === 'error' ? styles.error : ''}`} onClick={requestCurrentLocation} title='Use current location' aria-label='Use current location' aria-busy={locationStatus === 'loading'}>{locationStatus === 'success' ? <LocateFixed size={18} /> : <Locate size={18} />}</button>}
            </div>
            {latitudeError && <p id={latitudeErrorId} className={styles.coordinateError} role='alert'>{latitudeError}</p>}
            {longitudeError && <p id={longitudeErrorId} className={styles.coordinateError} role='alert'>{longitudeError}</p>}
        </div>
    );
});

function handleDecimalKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.key.length > 1) {
        return;
    }

    const input = event.currentTarget;
    const nextValue = `${input.value.slice(0, input.selectionStart ?? input.value.length)}${event.key}${input.value.slice(input.selectionEnd ?? input.value.length)}`;
    if (!/^-?\d*(?:\.\d*)?$/.test(nextValue)) {
        event.preventDefault();
    }
}

function getHemisphere(value: string, kind: keyof Coordinates): 'N' | 'S' | 'E' | 'W' {
    const isNegative = value.trim().startsWith('-');
    if (kind === 'latitude') {
        return isNegative ? 'S' : 'N';
    }

    return isNegative ? 'W' : 'E';
}