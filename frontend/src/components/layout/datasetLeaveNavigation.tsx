import { createContext, useContext } from 'react';

export type DatasetLeaveHandler = (proceed: () => void) => void;
export type DatasetLeaveNavigation = {
  register: (handler: DatasetLeaveHandler | null) => void;
  request: (proceed: () => void) => void;
};
export const DatasetLeaveNavigationContext = createContext<DatasetLeaveNavigation | null>(null);
export function useDatasetLeaveNavigation() { return useContext(DatasetLeaveNavigationContext); }
