import type { ReactNode } from 'react';
import type { Coordinates } from '../components/dateLocationUtils';
import type { TidePrediction, TideStation, WeightedTideExtreme, WeightedTideLevel } from './tideData';

export type TidesPageProps = {
    embedded?: boolean;
    initialCoordinates?: Coordinates;
    onCopyTextChange?: (text: string | null) => void;
    onHeaderControlsChange?: (controls: ReactNode | null) => void;
}

export type TideStationState = {
    status: 'loading' | 'success' | 'error';
    stations: TideStation[];
    message?: string;
}

export type CurrentTideStatus = WeightedTideLevel & {
    incoming: boolean;
    nextTide: WeightedTideExtreme;
    followingTide: WeightedTideExtreme | null;
}

export type WaveChartPoint = {
    x: number;
    y: number;
    extreme: WeightedTideExtreme;
}

export type WaveChartTick = {
    x: number;
    label: string;
}

export type TidesPageState = {
    embedded: boolean;
    coordinates: Coordinates;
    dateValue: string;
    now: Date;
    nowAdjusted: boolean;
    shouldRequestLocation: boolean;
    selectedDate: Date | null;
    stationState: TideStationState;
    predictions: TidePrediction[];
    weightedExtremes: WeightedTideExtreme[];
    currentTide: CurrentTideStatus | null;
    hasTideData: boolean;
    allPredictionsFailed: boolean;
    onDateChange: (value: string) => void;
    onCoordinatesChange: (value: Coordinates) => void;
    onTimeChange: (value: Date, timeZone?: string) => void;
    onResetTime: () => void;
    onShare: () => void;
}