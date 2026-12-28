import { createContext } from 'react';

export type UserLocation = {
    latitude: number;
    longitude: number;
};

export const UserLocationContext = createContext<UserLocation | null>(null);
