import { useContext } from 'react';
import { UserLocationContext, type UserLocation } from './userLocationContext';

export function useUserLocation(): UserLocation | null {
    return useContext(UserLocationContext);
}
