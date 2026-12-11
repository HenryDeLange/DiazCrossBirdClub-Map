import { Copyright } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import styles from './SpeciesMetadataIndicators.module.css';

type SpeciesMetadataIndicatorsProps = {
    attribution?: string;
    ariaLabel?: string;
    containedInCard?: boolean;
    compactTrigger?: boolean;
}

export function SpeciesMetadataIndicators({ attribution, ariaLabel = 'Show image attribution', containedInCard = false, compactTrigger = false }: Readonly<SpeciesMetadataIndicatorsProps>) {
    const [isPopupOpen, setIsPopupOpen] = useState(false);
    const indicatorsRef = useRef<HTMLSpanElement | null>(null);

    useEffect(() => {
        if (!isPopupOpen) {
            return;
        }

        const handleOutsidePointerDown = (event: PointerEvent) => {
            const indicators = indicatorsRef.current;
            if (indicators && event.target instanceof Node && !indicators.contains(event.target)) {
                setIsPopupOpen(false);
            }
        };

        document.addEventListener('pointerdown', handleOutsidePointerDown, true);
        return () => document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
    }, [isPopupOpen]);

    if (!attribution) {
        return null;
    }

    return (
        <span ref={indicatorsRef} className={`${styles.indicators}${containedInCard ? ` ${styles.containedIndicators}` : ''}`}>
            <button
                type='button'
                className={`${styles.trigger}${compactTrigger ? ` ${styles.compactTrigger}` : ''}`}
                aria-label={ariaLabel}
                aria-expanded={isPopupOpen}
                onClick={() => setIsPopupOpen((current) => !current)}
            >
                <Copyright className={styles.icon} aria-hidden='true' />
            </button>
            {isPopupOpen && (
                <span className={`${styles.popup}${containedInCard ? ` ${styles.containedPopup}` : ''}`} role='tooltip'>{attribution}</span>
            )}
        </span>
    );
}
