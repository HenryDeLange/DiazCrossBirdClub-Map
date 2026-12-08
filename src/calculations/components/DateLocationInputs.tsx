import { CalendarDays, MapPin } from 'lucide-react';
import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import styles from './DateLocationInputs.module.css';
import { CoordinateInputs } from './CoordinateInputs';
import { DateInput } from './DateInput';
import type { DateLocationInputsProps } from './dateLocationInputTypes';

type ControlPopup = 'date' | 'location';

export const DateLocationInputs = memo(function DateLocationInputs({ dateValue, onDateChange, coordinates, onCoordinatesChange, coordinatePrecision = 5, locationView = false, requestLocationOnMount = false, compactControls = false, onInputValidityChange, idPrefix }: Readonly<DateLocationInputsProps>) {
    const [openPopup, setOpenPopup] = useState<ControlPopup | null>(null);
    const inputsRef = useRef<HTMLDivElement | null>(null);
    const dateTriggerRef = useRef<HTMLButtonElement | null>(null);
    const locationTriggerRef = useRef<HTMLButtonElement | null>(null);
    const datePopupId = `${idPrefix}-date-controls`;
    const locationPopupId = `${idPrefix}-location-controls`;

    useEffect(() => {
        if (!compactControls || openPopup === null) {
            return;
        }

        const handleOutsidePointerDown = (event: PointerEvent) => {
            const inputs = inputsRef.current;
            if (inputs && event.target instanceof Node && !inputs.contains(event.target)) {
                setOpenPopup(null);
            }
        };

        document.addEventListener('pointerdown', handleOutsidePointerDown, true);
        return () => document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
    }, [compactControls, openPopup]);

    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (!compactControls || openPopup === null || event.key !== 'Escape') {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        setOpenPopup(null);
        (openPopup === 'date' ? dateTriggerRef : locationTriggerRef).current?.focus();
    };

    const togglePopup = (popup: ControlPopup) => {
        setOpenPopup((current) => current === popup ? null : popup);
    };

    return (
        <div ref={inputsRef} className={`${styles.inputs}${compactControls ? ` ${styles.inputsWithPopups}` : ''}`} onKeyDown={handleKeyDown}>
            {compactControls ? (
                <>
                    <div className={styles.dateControl}>
                        <button
                            ref={dateTriggerRef}
                            type='button'
                            className={`${styles.popupTrigger} ${styles.datePopupTrigger}`}
                            aria-label={openPopup === 'date' ? 'Hide date picker' : 'Show date picker'}
                            aria-expanded={openPopup === 'date'}
                            aria-controls={datePopupId}
                            title={openPopup === 'date' ? 'Hide date picker' : 'Show date picker'}
                            onClick={() => togglePopup('date')}
                        >
                            <CalendarDays size={18} aria-hidden='true' />
                        </button>
                        <div id={datePopupId} className={`${styles.datePopup}${openPopup === 'date' ? ` ${styles.popupOpen}` : ''}`} role='group' aria-label='Date controls'>
                            <DateInput dateValue={dateValue} onDateChange={onDateChange} idPrefix={idPrefix} />
                        </div>
                    </div>
                    <div className={styles.locationControl}>
                        <button
                            ref={locationTriggerRef}
                            type='button'
                            className={`${styles.popupTrigger} ${styles.locationPopupTrigger}`}
                            aria-label={openPopup === 'location' ? 'Hide location controls' : 'Show location controls'}
                            aria-expanded={openPopup === 'location'}
                            aria-controls={locationPopupId}
                            title={openPopup === 'location' ? 'Hide location controls' : 'Show location controls'}
                            onClick={() => togglePopup('location')}
                        >
                            <MapPin size={18} aria-hidden='true' />
                        </button>
                        <div id={locationPopupId} className={`${styles.locationPopup}${openPopup === 'location' ? ` ${styles.popupOpen}` : ''}`} role='group' aria-label='Location controls'>
                        <CoordinateInputs
                            dateValue={dateValue}
                            coordinates={coordinates}
                            onCoordinatesChange={onCoordinatesChange}
                            coordinatePrecision={coordinatePrecision}
                            locationView={locationView}
                            requestLocationOnMount={requestLocationOnMount}
                            onInputValidityChange={onInputValidityChange}
                        />
                        </div>
                    </div>
                </>
            ) : (
                <>
                    <DateInput dateValue={dateValue} onDateChange={onDateChange} idPrefix={idPrefix} />
                    <CoordinateInputs
                        dateValue={dateValue}
                        coordinates={coordinates}
                        onCoordinatesChange={onCoordinatesChange}
                        coordinatePrecision={coordinatePrecision}
                        locationView={locationView}
                        requestLocationOnMount={requestLocationOnMount}
                        onInputValidityChange={onInputValidityChange}
                    />
                </>
            )}
        </div>
    );
});