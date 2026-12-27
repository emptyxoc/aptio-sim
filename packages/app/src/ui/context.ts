import { createContext, useContext } from 'react';
import { useStore, type StoreApi } from 'zustand';
import type { AppState } from '../state/app-store.ts';
import type { AppStorage } from '../storage/storage.ts';

export interface AppServices { store: StoreApi<AppState>; storage: AppStorage; version: string }

export const AppContext = createContext<AppServices | null>(null);

export function useServices(): AppServices {
  const services = useContext(AppContext);
  if (!services) throw new Error('AppContext is missing');
  return services;
}

export function useApp<T>(select: (state: AppState) => T): T {
  return useStore(useServices().store, select);
}
