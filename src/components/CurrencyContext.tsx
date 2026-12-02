'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { Currency } from '@/lib/schema';

const CurrencyContext = createContext<Currency>('USD');

export function CurrencyProvider({ currency, children }: { currency: Currency; children: ReactNode }) {
  return <CurrencyContext.Provider value={currency}>{children}</CurrencyContext.Provider>;
}

export function useCurrency() {
  return useContext(CurrencyContext);
}
