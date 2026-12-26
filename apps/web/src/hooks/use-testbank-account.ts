"use client";

import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type TbAccount } from "@/lib/api";

const KEY = "nfa.testbank.token";

/**
 * The visitor's TestBank account. The token is the only key to it and stays in this browser;
 * the API stores just its hash. Nothing is opened until the visitor asks for test naira, so a
 * page view never creates an account.
 */
export function useTestbankAccount(owner?: string | null) {
  const qc = useQueryClient();
  const [token, setToken] = useState<string | null>(() => (typeof window !== "undefined" ? localStorage.getItem(KEY) : null));

  const account = useQuery({
    queryKey: ["testbank-account", token],
    enabled: !!token,
    retry: false,
    queryFn: async () => {
      try {
        return (await api.tbMe(token!)).account;
      } catch (e) {
        // The account is gone (a reset test database): forget the token and start again.
        localStorage.removeItem(KEY);
        setToken(null);
        throw e;
      }
    },
  });

  /** Shows the balance a payment response reported at once, then re-reads the account and its history. */
  const spent = useCallback((balanceKobo: string | undefined) => {
    const key = ["testbank-account", localStorage.getItem(KEY)];
    if (balanceKobo) qc.setQueryData<TbAccount>(key, (a) => (a ? { ...a, balanceKobo } : a));
    void qc.invalidateQueries({ queryKey: key });
  }, [qc]);

  /** Opens an account if there is none, then adds ₦200,000 of test naira. */
  const faucet = useCallback(async () => {
    let t = localStorage.getItem(KEY);
    if (!t) {
      const opened = await api.tbOpen(owner ?? undefined);
      t = opened.token;
      localStorage.setItem(KEY, t);
      setToken(t);
    }
    const { account: a } = await api.tbFaucet(t);
    // A new account starts a balance read alongside this top-up. If that older answer landed
    // last it would put ₦0 back on screen, so drop it before showing the topped-up balance.
    const key = ["testbank-account", t];
    await qc.cancelQueries({ queryKey: key });
    qc.setQueryData(key, a);
    return a;
  }, [owner, qc]);

  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ["testbank-account"] }), [qc]);

  return { token, account: account.data ?? null, loading: !!token && account.isLoading, faucet, refresh, spent };
}

export type TestbankAccountHandle = ReturnType<typeof useTestbankAccount>;
