import * as geojson from 'geojson';
import { Layer } from 'leaflet';
import type { FeatureProps } from '../geojson/types';
import styles from './featurePopup.module.css';
import { formatFeatureMeasurements, getFeatureMeasurements } from './geometryMeasurements';
import { escapeHtml } from './htmlUtils';

export function onEachFeatureShowPopup(
    feature: geojson.Feature<geojson.Geometry, FeatureProps>,
    layer: Layer,
    allowPointPopup = false,
    onTitleClick?: (searchText: string) => void
) {
    if (!feature.geometry) {
        return;
    }

    if (feature.geometry.type === 'Point' && feature.properties.category !== 'spot' && !allowPointPopup) {
        return;
    }

    const isMeasurable = feature.geometry.type.includes('Line') || feature.geometry.type.includes('Polygon');
    const measurementsMarkup = isMeasurable
        ? `<span class='${styles.measurements}' data-measurements aria-hidden='true'>…</span>`
        : '';

    layer.bindPopup(`
        <div class='${styles.content}'>
            <button class='${styles.title}' type='button'>${escapeHtml(feature.properties.name ?? '')}</button>
            <div class='${styles.description}'>${escapeHtml(feature.properties.description ?? '')}</div>
            ${measurementsMarkup}
        </div>
    `);

    if (isMeasurable) {
        layer.on('popupopen', (event) => {
            getFeatureMeasurements(feature).then((measurements) => {
                const element = event.popup.getElement()?.querySelector<HTMLElement>('[data-measurements]');
                const text = formatFeatureMeasurements(measurements);
                if (element && text) {
                    element.textContent = text;
                }
            });
        });
    }

    if (onTitleClick && feature.properties.name) {
        layer.on('popupopen', (event) => {
            const title = event.popup.getElement()?.querySelector<HTMLButtonElement>(`.${styles.title}`);
            if (title) {
                title.onclick = () => onTitleClick(feature.properties.name!);
            }
        });
    }
}

