import { useCallback, useEffect, useRef, useState } from 'react';
import { formatCoordinate, isValidDateInput, roundCoordinate, type Coordinates } from './dateLocationUtils';

export type LocationStatus = 'idle' | 'loading' | 'success' | 'error';

type UseCoordinateInputsOptions = {
    dateValue: string;
    coordinates: Coordinates;
    onCoordinatesChange: (coordinates: Coordinates) => void;
    coordinatePrecision: number;
    requestLocationOnMount: boolean;
    onInputValidityChange?: (isValid: boolean) => void;
}

type CoordinateInputsState = {
    latitudeInput: string;
    longitudeInput: string;
    latitudeError: string | null;
    longitudeError: string | null;
    locationStatus: LocationStatus;
    handleCoordinateInput: (kind: keyof Coordinates, value: string) => void;
    normalizeCoordinateInput: (kind: keyof Coordinates) => void;
    handleCoordinateFocus: (kind: keyof Coordinates) => void;
    handleCoordinateBlur: (kind: keyof Coordinates) => void;
    requestCurrentLocation: () => void;
}

const decimalInputPattern = /^-?\d*(?:\.\d*)?$/;

export function useCoordinateInputs({ dateValue, coordinates, onCoordinatesChange, coordinatePrecision, requestLocationOnMount, onInputValidityChange }: Readonly<UseCoordinateInputsOptions>): CoordinateInputsState {
    const [latitudeInput, setLatitudeInput] = useState(formatCoordinate(coordinates.latitude, coordinatePrecision));
    const [longitudeInput, setLongitudeInput] = useState(formatCoordinate(coordinates.longitude, coordinatePrecision));
    const [locationStatus, setLocationStatus] = useState<LocationStatus>(requestLocationOnMount ? 'loading' : 'idle');
    const focusedKindRef = useRef<keyof Coordinates | null>(null);
    const dirtyKindsRef = useRef<Set<keyof Coordinates>>(new Set());
    const previousCoordinatesRef = useRef<Coordinates>(coordinates);
    const hasManuallyEditedCoordinatesRef = useRef(false);

    const updateLocationInputs = useCallback((nextCoordinates: Coordinates) => {
        onCoordinatesChange(nextCoordinates);
        setLatitudeInput(formatCoordinate(nextCoordinates.latitude, coordinatePrecision));
        setLongitudeInput(formatCoordinate(nextCoordinates.longitude, coordinatePrecision));
    }, [coordinatePrecision, onCoordinatesChange]);

    // Sync later prop changes into the input strings, but never while the
    // field is focused or holds an uncommitted edit.
    useEffect(() => {
        const previous = previousCoordinatesRef.current;
        previousCoordinatesRef.current = coordinates;
        if (previous.latitude === coordinates.latitude && previous.longitude === coordinates.longitude) {
            return;
        }

        if (focusedKindRef.current !== 'latitude' && !dirtyKindsRef.current.has('latitude')) {
            const formatted = formatCoordinate(coordinates.latitude, coordinatePrecision);
            setLatitudeInput((current) => (current !== formatted ? formatted : current));
        }
        if (focusedKindRef.current !== 'longitude' && !dirtyKindsRef.current.has('longitude')) {
            const formatted = formatCoordinate(coordinates.longitude, coordinatePrecision);
            setLongitudeInput((current) => (current !== formatted ? formatted : current));
        }
    }, [coordinates, coordinatePrecision]);

    useEffect(() => {
        if (!requestLocationOnMount) {
            return;
        }

        requestGeolocation(coordinatePrecision,
            (nextCoordinates) => {
                if (hasManuallyEditedCoordinatesRef.current || focusedKindRef.current !== null) {
                    setLocationStatus('idle');
                    return;
                }
                updateLocationInputs(nextCoordinates);
                setLocationStatus('success');
            },
            () => {
                setLocationStatus('error');
            }
        );
    }, [coordinatePrecision, requestLocationOnMount, updateLocationInputs]);

    useEffect(() => {
        if (locationStatus === 'idle' || locationStatus === 'loading') {
            return;
        }

        const timeoutId = window.setTimeout(() => {
            setLocationStatus('idle');
        }, locationStatus === 'success' ? 1900 : 2600);

        return () => window.clearTimeout(timeoutId);
    }, [locationStatus]);

    useEffect(() => {
        const hasValidLatitude = isValidCoordinateInput(latitudeInput, 'latitude');
        const hasValidLongitude = isValidCoordinateInput(longitudeInput, 'longitude');
        onInputValidityChange?.(isValidDateInput(dateValue) && hasValidLatitude && hasValidLongitude);
    }, [dateValue, latitudeInput, longitudeInput, onInputValidityChange]);

    const handleCoordinateFocus = useCallback((kind: keyof Coordinates) => {
        focusedKindRef.current = kind;
    }, []);

    const handleCoordinateBlur = useCallback((kind: keyof Coordinates) => {
        if (focusedKindRef.current === kind) {
            focusedKindRef.current = null;
        }
        dirtyKindsRef.current.delete(kind);
    }, []);

    const handleCoordinateInput = useCallback((kind: keyof Coordinates, value: string) => {
        if (!decimalInputPattern.test(value)) {
            return;
        }

        hasManuallyEditedCoordinatesRef.current = true;
        dirtyKindsRef.current.add(kind);

        if (kind === 'latitude') {
            setLatitudeInput(value);
        }
        else {
            setLongitudeInput(value);
        }

        const nextLatitude = kind === 'latitude' ? value : latitudeInput;
        const nextLongitude = kind === 'longitude' ? value : longitudeInput;
        onInputValidityChange?.(isValidDateInput(dateValue) && isValidCoordinateInput(nextLatitude, 'latitude') && isValidCoordinateInput(nextLongitude, 'longitude'));

        if (isIncompleteCoordinateInput(value)) {
            return;
        }

        const numericValue = Number(value);
        const isInRange = kind === 'latitude'
            ? numericValue >= -90 && numericValue <= 90
            : numericValue >= -180 && numericValue <= 180;

        if (Number.isFinite(numericValue) && isInRange) {
            onCoordinatesChange({ ...coordinates, [kind]: roundCoordinate(numericValue, coordinatePrecision) });
        }
    }, [coordinates, coordinatePrecision, dateValue, latitudeInput, longitudeInput, onCoordinatesChange, onInputValidityChange]);

    const normalizeCoordinateInput = useCallback((kind: keyof Coordinates) => {
        const value = kind === 'latitude' ? latitudeInput : longitudeInput;

        if (isIncompleteCoordinateInput(value)) {
            return;
        }

        const numericValue = Number(value);
        const isInRange = kind === 'latitude'
            ? numericValue >= -90 && numericValue <= 90
            : numericValue >= -180 && numericValue <= 180;

        if (!Number.isFinite(numericValue) || !isInRange) {
            return;
        }

        const roundedValue = roundCoordinate(numericValue, coordinatePrecision);
        onCoordinatesChange({ ...coordinates, [kind]: roundedValue });

        if (kind === 'latitude') {
            setLatitudeInput(formatCoordinate(roundedValue, coordinatePrecision));
        }
        else {
            setLongitudeInput(formatCoordinate(roundedValue, coordinatePrecision));
        }
    }, [coordinates, coordinatePrecision, latitudeInput, longitudeInput, onCoordinatesChange]);

    const requestCurrentLocation = useCallback(() => {
        hasManuallyEditedCoordinatesRef.current = false;
        setLocationStatus('loading');
        requestGeolocation(coordinatePrecision,
            (nextCoordinates) => {
                updateLocationInputs(nextCoordinates);
                setLocationStatus('success');
            },
            () => {
                setLocationStatus('error');
            }
        );
    }, [coordinatePrecision, updateLocationInputs]);

    return {
        latitudeInput,
        longitudeInput,
        latitudeError: getRangeError(latitudeInput, 'latitude'),
        longitudeError: getRangeError(longitudeInput, 'longitude'),
        locationStatus,
        handleCoordinateInput,
        normalizeCoordinateInput,
        handleCoordinateFocus,
        handleCoordinateBlur,
        requestCurrentLocation
    };
}

function getRangeError(value: string, kind: keyof Coordinates): string | null {
    // Incomplete entries ('' / '-' / '.' / '-.') are still being typed, so
    // stay silent and preserve the decimal-entry flow.
    if (isIncompleteCoordinateInput(value)) {
        return null;
    }

    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) {
        return null;
    }

    const [minimum, maximum, label] = kind === 'latitude' ? [-90, 90, 'Latitude'] : [-180, 180, 'Longitude'];
    return numericValue >= minimum && numericValue <= maximum ? null : `${label} must be between ${minimum} and ${maximum}.`;
}

function requestGeolocation(precision: number, onSuccess: (coordinates: Coordinates) => void, onError: () => void): void {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
        onError();
        return;
    }

    navigator.geolocation.getCurrentPosition(
        (position) => onSuccess({
            latitude: roundCoordinate(position.coords.latitude, precision),
            longitude: roundCoordinate(position.coords.longitude, precision)
        }),
        onError,
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }
    );
}

function isIncompleteCoordinateInput(value: string): boolean {
    return value === '' || value === '-' || value === '.' || value === '-.';
}

function isValidCoordinateInput(value: string, kind: keyof Coordinates): boolean {
    if (isIncompleteCoordinateInput(value)) {
        return false;
    }

    const numericValue = Number(value);
    const isInRange = kind === 'latitude'
        ? numericValue >= -90 && numericValue <= 90
        : numericValue >= -180 && numericValue <= 180;

    return Number.isFinite(numericValue) && isInRange;
}