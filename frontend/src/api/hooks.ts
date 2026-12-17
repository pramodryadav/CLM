import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { RefItem } from './types';

interface LookupUser {
  id: number;
  name: string;
  role: string;
}

const STALE = 5 * 60 * 1000;

export const useContractTypes = () =>
  useQuery({ queryKey: ['contract-types'], staleTime: STALE, queryFn: () => api.get<{ items: RefItem[] }>('/config/contract-types').then((r) => r.items) });

export const useLegalEntities = () =>
  useQuery({ queryKey: ['legal-entities'], staleTime: STALE, queryFn: () => api.get<{ items: RefItem[] }>('/config/legal-entities').then((r) => r.items) });

export const useUserLookup = () =>
  useQuery({ queryKey: ['user-lookup'], staleTime: STALE, queryFn: () => api.get<{ items: LookupUser[] }>('/users/lookup').then((r) => r.items) });
