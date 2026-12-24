"use client";

import React, { createContext, useCallback, useContext } from "react";
import { useAppData, type AppData } from "@/lib/useAppData";
import { createClient } from "@/lib/supabase/client";
import { setHideBalancesFlag } from "@/lib/format";

interface DataCtx {
  data: AppData | null;
  loading: boolean;
  error: string | null;
  noHousehold: boolean;
  reload: () => void;
  setHousehold: (hid: string) => void;
  /** Sembunyikan semua nominal (persisten per pengguna, fitur 0010). */
  hideBalances: boolean;
  toggleHideBalances: () => Promise<void>;
}

const Ctx = createContext<DataCtx>({
  data: null,
  loading: true,
  error: null,
  noHousehold: false,
  reload: () => {},
  setHousehold: () => {},
  hideBalances: false,
  toggleHideBalances: async () => {},
});

export function DataProvider({ children }: { children: React.ReactNode }) {
  const value = useAppData();

  const toggleHideBalances = useCallback(async () => {
    if (!value.data) return;
    const next = !value.data.hideBalances;
    // Terapkan seketika di formatter global, lalu persistenkan.
    setHideBalancesFlag(next);
    const supabase = createClient();
    await supabase.from("user_preferences").upsert({
      user_id: value.data.userId,
      hide_balances: next,
      updated_at: new Date().toISOString(),
    });
    value.reload();
  }, [value]);

  return (
    <Ctx.Provider value={{ ...value, hideBalances: value.data?.hideBalances ?? false, toggleHideBalances }}>
      {children}
    </Ctx.Provider>
  );
}

export function useData(): DataCtx {
  return useContext(Ctx);
}
