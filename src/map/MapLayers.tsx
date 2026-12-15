import { memo, useEffect, useState } from 'react';
import { LayerGroup, LayersControl, TileLayer, useMap } from 'react-leaflet';
import { outings } from './geojson/outings';
import { points } from './geojson/points';
import { routes } from './geojson/routes';
import { spots } from './geojson/spots';
import { GenericGeoJSONLayer, SpotNameLabels } from './layers/GenericGeoJSONLayer';
import { LayerStateSync } from './layers/LayerStateSync';
import type { LayerState, LayerStateSetter } from './layers/layerState';
import type { LocationTabName } from './locationUtils';

type MapLayersProps = {
    isDarkMode: boolean;
    layerState: LayerState;
    onLayerStateChange: LayerStateSetter;
    onTextMarkerClick: (searchText: string, tab: LocationTabName) => void;
}

const subdomains = ['mt0', 'mt1', 'mt2', 'mt3'];
const maxZoom = 20;
const spotLabelMinZoom = 15;
const locationLabelMinZoom = 13;
const shapeLayerMinZoom = 10;

export const MapLayers = memo(function MapLayers({ isDarkMode, layerState, onLayerStateChange, onTextMarkerClick }: Readonly<MapLayersProps>) {
    const map = useMap();
    const [showSpotLabels, setShowSpotLabels] = useState(() => map.getZoom() >= spotLabelMinZoom);
    const [showShapeLayers, setShowShapeLayers] = useState(() => map.getZoom() >= shapeLayerMinZoom);

    useEffect(() => {
        const updateLabelVisibility = () => {
            const zoom = map.getZoom();
            const shouldShowSpotLabels = zoom >= spotLabelMinZoom;
            const shouldShowShapeLayers = zoom >= shapeLayerMinZoom;
            map.getContainer().classList.toggle('hide-location-labels', zoom < locationLabelMinZoom);
            setShowSpotLabels((current) => current === shouldShowSpotLabels ? current : shouldShowSpotLabels);
            setShowShapeLayers((current) => current === shouldShowShapeLayers ? current : shouldShowShapeLayers);
        };

        updateLabelVisibility();
        map.on('zoomend', updateLabelVisibility);
        return () => {
            map.off('zoomend', updateLabelVisibility);
            map.getContainer().classList.remove('hide-location-labels');
        };
    }, [map]);

    return (
        <>
            <LayersControl position='topright'>
                <LayersControl.BaseLayer name='Google Maps - Street' checked={layerState.baseLayer === 'Google Maps - Street'}>
                    <TileLayer
                        url={isDarkMode
                            ? 'https://{s}.google.com/vt?lyrs=m&x={x}&y={y}&z={z}' // TODO: Need to use Google Maps API key for dark layer
                            : 'https://{s}.google.com/vt?lyrs=m&x={x}&y={y}&z={z}'}
                        maxZoom={maxZoom}
                        subdomains={subdomains}
                    />
                </LayersControl.BaseLayer>
                <LayersControl.BaseLayer name='Google Maps - Hybrid' checked={layerState.baseLayer === 'Google Maps - Hybrid'}>
                    <TileLayer
                        url='https://{s}.google.com/vt?lyrs=s,h&x={x}&y={y}&z={z}'
                        maxZoom={maxZoom}
                        subdomains={subdomains}
                    />
                </LayersControl.BaseLayer>
                <LayersControl.BaseLayer name='Google Maps - Satellite' checked={layerState.baseLayer === 'Google Maps - Satellite'}>
                    <TileLayer
                        url='https://{s}.google.com/vt?lyrs=s&x={x}&y={y}&z={z}'
                        maxZoom={maxZoom}
                        subdomains={subdomains}
                    />
                </LayersControl.BaseLayer>
                <LayersControl.Overlay name='Birding Routes' checked={layerState.overlays['Birding Routes']}>
                    <LayerGroup>
                        {showShapeLayers && routes.map((layer, index) => (
                            <GenericGeoJSONLayer
                                key={index}
                                layer={layer}
                                onTextMarkerClick={(searchText) => onTextMarkerClick(searchText, 'Routes')}
                            />
                        ))}
                    </LayerGroup>
                </LayersControl.Overlay>
                <LayersControl.Overlay name='Birding Points' checked={layerState.overlays['Birding Points']}>
                    <LayerGroup>
                        {showShapeLayers && points.map((layer, index) => (
                            <GenericGeoJSONLayer
                                key={index}
                                layer={layer}
                                onTextMarkerClick={(searchText) => onTextMarkerClick(searchText, 'Points')}
                            />
                        ))}
                        {showShapeLayers && showSpotLabels && points.map((layer, index) => (
                            <SpotNameLabels
                                key={`spot-label-${index}`}
                                layer={layer}
                                onTextMarkerClick={(searchText) => onTextMarkerClick(searchText, 'Points')}
                            />
                        ))}
                    </LayerGroup>
                </LayersControl.Overlay>
                <LayersControl.Overlay name='Birding Spots' checked={layerState.overlays['Birding Spots']}>
                    <LayerGroup>
                        {showShapeLayers && spots.map((layer, index) => (
                            <GenericGeoJSONLayer
                                key={index}
                                layer={layer}
                                onTextMarkerClick={(searchText) => onTextMarkerClick(searchText, 'Spots')}
                            />
                        ))}
                        {showShapeLayers && showSpotLabels && spots.map((layer, index) => (
                            <SpotNameLabels
                                key={`spot-label-${index}`}
                                layer={layer}
                                onTextMarkerClick={(searchText) => onTextMarkerClick(searchText, 'Spots')}
                            />
                        ))}
                    </LayerGroup>
                </LayersControl.Overlay>
                <LayersControl.Overlay name='Birding Outings' checked={layerState.overlays['Birding Outings']}>
                    <LayerGroup>
                        {showShapeLayers && outings.map((layer, index) => (
                            <GenericGeoJSONLayer
                                key={index}
                                layer={layer}
                                onTextMarkerClick={(searchText) => onTextMarkerClick(searchText, 'Outings')}
                            />
                        ))}
                        {showShapeLayers && showSpotLabels && outings.map((layer, index) => (
                            <SpotNameLabels
                                key={`spot-label-${index}`}
                                layer={layer}
                                onTextMarkerClick={(searchText) => onTextMarkerClick(searchText, 'Outings')}
                            />
                        ))}
                    </LayerGroup>
                </LayersControl.Overlay>
            </LayersControl>
            <LayerStateSync onLayerStateChange={onLayerStateChange} />
        </>
    );
});