"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type {
  Account,
  AppNotification,
  AuditLog,
  BudgetCategory,
  BudgetUsage,
  DebtOverview,
  DebtPayment,
  EmergencyFundStatus,
  EmergencyFundTransaction,
  EntryReaction,
  GoalProgress,
  HouseholdMember,
  HouseholdSettings,
  Income,
  InvestmentIncome,
  InvestmentTransaction,
  IncomeSource,
  NetWorth,
  PortfolioPosition,
  ReceivableOverview,
  ReceivablePayment,
  RecurringTransaction,
  SplitBill,
  SplitItem,
  SplitParticipant,
  SplitSettlement,
  SplitShare,
  Transaction,
  TransferRecord,
  MarketPrice,
  ImportBatch,
  StudentSettings,
  StudentAllowance,
  StudentChallenge,
} from "@/lib/types";
import { setHideBalancesFlag } from "@/lib/format";
import { setPersonNames } from "@/lib/helpers";

/** PostgREST dapat mengembalikan NUMERIC sebagai string; paksa number. */
function n(v: unknown): number {
  if (v === null || v === undefined) return 0;
  const x = typeof v === "string" ? parseFloat(v) : (v as number);
  return Number.isFinite(x) ? x : 0;
}

export interface AppData {
  userId: string;
  memberships: HouseholdMember[];
  householdMembers: HouseholdMember[];
  householdId: string;
  accounts: Account[];
  categories: BudgetCategory[];
  usage: BudgetUsage[];
  incomes: Income[];
  transactions: Transaction[];
  emergency: EmergencyFundStatus | null;
  emergencyTx: EmergencyFundTransaction[];
  positions: PortfolioPosition[];
  investmentTx: InvestmentTransaction[];
  investmentIncome: InvestmentIncome[];
  debts: DebtOverview[];
  debtPayments: DebtPayment[];
  goals: GoalProgress[];
  recurring: RecurringTransaction[];
  notifications: AppNotification[];
  auditLogs: AuditLog[];
  netWorth: NetWorth | null;
  /** Fitur 0010 */
  receivables: ReceivableOverview[];
  receivablePayments: ReceivablePayment[];
  splitBills: SplitBill[];
  splitParticipants: SplitParticipant[];
  splitItems: SplitItem[];
  splitShares: SplitShare[];
  splitSettlements: SplitSettlement[];
  reactions: EntryReaction[];
  settings: HouseholdSettings | null;
  hideBalances: boolean;
  /** Catatan pendukung yang juga bisa diedit (0013). */
  incomeSources: IncomeSource[];
  transfers: TransferRecord[];
  marketPrices: MarketPrice[];
  importBatches: ImportBatch[];
  /** Mode Pelajar (0014) */
  studentSettings: StudentSettings | null;
  studentAllowances: StudentAllowance[];
  studentChallenges: StudentChallenge[];
  /** false bila migrasi 0014 belum terpasang di database. */
  studentReady: boolean;
}

const HOUSEHOLD_KEY = "cashflow_household_id";

export function useAppData() {
  const [data, setData] = useState<AppData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [noHousehold, setNoHousehold] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setLoading(false);
        return;
      }
      const { data: memberships, error: mErr } = await supabase
        .from("household_members")
        .select("*, households(*)")
        .eq("user_id", user.id)
        .order("joined_at", { ascending: true });
      if (mErr) throw mErr;
      const mem = (memberships ?? []) as HouseholdMember[];
      if (mem.length === 0) {
        setNoHousehold(true);
        setLoading(false);
        return;
      }
      const saved =
        typeof window !== "undefined" ? localStorage.getItem(HOUSEHOLD_KEY) : null;
      const active =
        mem.find((m) => m.household_id === saved) ?? mem[0];
      const hid = active.household_id;

      const [
        membersR,
        accountsR, categoriesR, usageR, incomesR, txR, efR, efTxR,
        positionsR, invTxR, invIncR, debtsR, debtPayR, goalsR,
        recurringR, notifR, auditR, nwR,
        recvR, recvPayR, sbR, sbPartR, sbItemR, sbShareR, sbSettleR,
        reactR, settingsR, prefsR,
        sourcesR, transfersR, pricesR, batchesR,
        studentSetR, studentAllowR, studentChalR,
      ] = await Promise.all([
        supabase.from("household_members").select("*").eq("household_id", hid).order("joined_at"),
        supabase.from("account_balances").select("*").eq("household_id", hid).order("created_at"),
        supabase.from("budget_categories").select("*").eq("household_id", hid).order("priority"),
        supabase.from("v_budget_usage").select("*").eq("household_id", hid),
        supabase.from("incomes").select("*").eq("household_id", hid).order("date", { ascending: false }).limit(200),
        supabase.from("transactions").select("*").eq("household_id", hid).order("date", { ascending: false }).order("created_at", { ascending: false }).limit(300),
        supabase.from("emergency_fund_status").select("*").eq("household_id", hid).maybeSingle(),
        supabase.from("emergency_fund_transactions").select("*").eq("household_id", hid).order("date", { ascending: false }).limit(100),
        supabase.from("portfolio_positions").select("*").eq("household_id", hid).order("name"),
        supabase.from("investment_transactions").select("*").eq("household_id", hid).order("date", { ascending: false }).limit(200),
        supabase.from("investment_income").select("*").eq("household_id", hid).order("date", { ascending: false }).limit(200),
        supabase.from("debt_overview").select("*").eq("household_id", hid).order("created_at"),
        supabase.from("debt_payments").select("*").eq("household_id", hid).order("date", { ascending: false }).limit(200),
        supabase.from("goal_progress").select("*").eq("household_id", hid).order("priority"),
        supabase.from("recurring_transactions").select("*").eq("household_id", hid).order("next_date"),
        supabase.from("notifications").select("*").eq("household_id", hid).order("created_at", { ascending: false }).limit(100),
        supabase.from("audit_logs").select("*").eq("household_id", hid).order("created_at", { ascending: false }).limit(100),
        supabase.from("household_net_worth").select("*").eq("household_id", hid).maybeSingle(),
        supabase.from("receivable_overview").select("*").eq("household_id", hid).order("date", { ascending: false }).limit(200),
        supabase.from("receivable_payments").select("*").eq("household_id", hid).order("date", { ascending: false }).limit(200),
        supabase.from("split_bills").select("*").eq("household_id", hid).order("date", { ascending: false }).limit(100),
        supabase.from("split_bill_participants").select("*").eq("household_id", hid).limit(500),
        supabase.from("split_bill_items").select("*").eq("household_id", hid).limit(500),
        supabase.from("split_bill_shares").select("*").eq("household_id", hid).limit(1000),
        supabase.from("split_bill_settlements").select("*").eq("household_id", hid).order("date", { ascending: false }).limit(200),
        supabase.from("entry_reactions").select("*").eq("household_id", hid).order("created_at", { ascending: false }).limit(200),
        supabase.from("household_settings").select("*").eq("household_id", hid).maybeSingle(),
        supabase.from("user_preferences").select("*").eq("user_id", user.id).maybeSingle(),
        supabase.from("income_sources").select("*").eq("household_id", hid).order("name"),
        supabase.from("transfers").select("*").eq("household_id", hid).order("date", { ascending: false }).limit(200),
        supabase.from("market_prices").select("*").eq("household_id", hid).order("captured_at", { ascending: false }).limit(200),
        supabase.from("import_batches").select("*").eq("household_id", hid).order("created_at", { ascending: false }).limit(100),
        supabase.from("student_settings").select("*").eq("household_id", hid).maybeSingle(),
        supabase.from("student_allowances").select("*").eq("household_id", hid).order("date", { ascending: false }).limit(200),
        supabase.from("student_challenges").select("*").eq("household_id", hid).order("created_at", { ascending: false }).limit(100),
      ]);
      const firstError =
        accountsR.error || categoriesR.error || usageR.error || incomesR.error ||
        txR.error || efR.error || positionsR.error || debtsR.error || nwR.error;
      if (firstError) throw firstError;

      setData({
        userId: user.id,
        memberships: mem,
        householdMembers: (membersR.data ?? []) as HouseholdMember[],
        householdId: hid,
        accounts: (accountsR.data ?? []).map((a) => ({
          ...a,
          opening_balance: n(a.opening_balance),
          balance: n(a.balance),
          currency: (a as { currency?: string }).currency ?? "IDR",
          fx_rate: n((a as { fx_rate?: unknown }).fx_rate ?? 1) || 1,
          balance_idr: n((a as { balance_idr?: unknown }).balance_idr ?? a.balance),
        })) as Account[],
        categories: (categoriesR.data ?? []).map((c) => ({
          ...c,
          percentage: n(c.percentage),
          spending_limit: c.spending_limit === null ? null : n(c.spending_limit),
        })) as BudgetCategory[],
        usage: (usageR.data ?? []).map((u) => ({
          ...u,
          percentage: n(u.percentage),
          spending_limit: u.spending_limit === null ? null : n(u.spending_limit),
          allocated: n(u.allocated),
          spent: n(u.spent),
          remaining: n(u.remaining),
        })) as BudgetUsage[],
        incomes: (incomesR.data ?? []).map((i) => ({ ...i, amount: n(i.amount) })) as Income[],
        transactions: (txR.data ?? []).map((t) => ({ ...t, amount: n(t.amount) })) as Transaction[],
        emergency: efR.data
          ? {
              ...efR.data,
              monthly_mandatory_expenses: n(efR.data.monthly_mandatory_expenses),
              multiplier: n(efR.data.multiplier),
              target_amount: n(efR.data.target_amount),
              balance: n(efR.data.balance),
              progress_pct: n(efR.data.progress_pct),
              shortfall: n(efR.data.shortfall),
            }
          : null,
        emergencyTx: (efTxR.data ?? []).map((t) => ({ ...t, amount: n(t.amount) })) as EmergencyFundTransaction[],
        positions: (positionsR.data ?? []).map((p) => ({
          ...p,
          id: p.instrument_id,
          units: n(p.units),
          cost_basis: n(p.cost_basis),
          avg_cost: p.avg_cost === null ? null : n(p.avg_cost),
          latest_price: p.latest_price === null ? null : n(p.latest_price),
          nominal_value: p.nominal_value === null ? null : n(p.nominal_value),
          market_value: p.market_value === null ? null : n(p.market_value),
          unrealized_pl: p.unrealized_pl === null ? null : n(p.unrealized_pl),
        })) as PortfolioPosition[],
        investmentTx: (invTxR.data ?? []).map((t) => ({
          ...t,
          quantity: n(t.quantity),
          price: n(t.price),
          fee: n(t.fee),
          realized_pl: t.realized_pl === null ? null : n(t.realized_pl),
          target_cost_basis:
            (t as { target_cost_basis?: unknown }).target_cost_basis == null
              ? null
              : n((t as { target_cost_basis?: unknown }).target_cost_basis),
        })) as InvestmentTransaction[],
        investmentIncome: (invIncR.data ?? []).map((t) => ({ ...t, amount: n(t.amount) })) as InvestmentIncome[],
        debts: (debtsR.data ?? []).map((d) => ({
          ...d,
          initial_amount: n(d.initial_amount),
          interest_rate: n(d.interest_rate),
          monthly_payment: d.monthly_payment === null ? null : n(d.monthly_payment),
          paid_principal: n(d.paid_principal),
          paid_interest: n(d.paid_interest),
          outstanding: n(d.outstanding),
        })) as DebtOverview[],
        debtPayments: (debtPayR.data ?? []).map((p) => ({
          ...p,
          principal_amount: n(p.principal_amount),
          interest_amount: n(p.interest_amount),
        })) as DebtPayment[],
        goals: (goalsR.data ?? []).map((g) => ({
          ...g,
          target_amount: n(g.target_amount),
          contributed: n(g.contributed),
          progress_pct: g.progress_pct === null ? null : n(g.progress_pct),
        })) as GoalProgress[],
        recurring: (recurringR.data ?? []).map((r) => ({ ...r, amount: n(r.amount) })) as RecurringTransaction[],
        notifications: (notifR.data ?? []) as AppNotification[],
        auditLogs: (auditR.data ?? []) as AuditLog[],
        netWorth: nwR.data
          ? {
              household_id: nwR.data.household_id,
              accounts_total: n(nwR.data.accounts_total),
              investments_value: n(nwR.data.investments_value),
              debts_outstanding: n(nwR.data.debts_outstanding),
              net_worth: n(nwR.data.net_worth),
              receivables_outstanding: n(
                (nwR.data as { receivables_outstanding?: unknown }).receivables_outstanding
              ),
            }
          : null,
        receivables: (recvR.data ?? []).map((r) => ({
          ...r,
          amount: n(r.amount),
          received: n(r.received),
          outstanding: n(r.outstanding),
        })) as ReceivableOverview[],
        receivablePayments: (recvPayR.data ?? []).map((p) => ({
          ...p,
          amount: n(p.amount),
        })) as ReceivablePayment[],
        splitBills: (sbR.data ?? []).map((b) => ({
          ...b,
          tax_pct: n(b.tax_pct),
          service_pct: n(b.service_pct),
        })) as SplitBill[],
        splitParticipants: (sbPartR.data ?? []) as SplitParticipant[],
        splitItems: (sbItemR.data ?? []).map((i) => ({
          ...i,
          amount: n(i.amount),
        })) as SplitItem[],
        splitShares: (sbShareR.data ?? []).map((s) => ({
          ...s,
          amount: n(s.amount),
        })) as SplitShare[],
        splitSettlements: (sbSettleR.data ?? []).map((s) => ({
          ...s,
          amount: n(s.amount),
        })) as SplitSettlement[],
        reactions: (reactR.data ?? []) as EntryReaction[],
        settings: (settingsR.data as HouseholdSettings | null) ?? null,
        hideBalances: Boolean(
          (prefsR.data as { hide_balances?: boolean } | null)?.hide_balances
        ),
        incomeSources: (sourcesR.data ?? []) as IncomeSource[],
        transfers: (transfersR.data ?? []).map((t) => ({
          ...t,
          amount: n(t.amount),
        })) as TransferRecord[],
        marketPrices: (pricesR.data ?? []).map((t) => ({
          ...t,
          price: n(t.price),
        })) as MarketPrice[],
        importBatches: (batchesR.data ?? []) as ImportBatch[],
        studentSettings: studentSetR.data
          ? {
              ...(studentSetR.data as StudentSettings),
              pct_tabungan: n(studentSetR.data.pct_tabungan),
              pct_investasi: n(studentSetR.data.pct_investasi),
              pct_jajan: n(studentSetR.data.pct_jajan),
              pct_transport: n(studentSetR.data.pct_transport),
              pct_sekolah: n(studentSetR.data.pct_sekolah),
              pct_berbagi: n(studentSetR.data.pct_berbagi),
              weekly_saving_target:
                studentSetR.data.weekly_saving_target === null
                  ? null
                  : n(studentSetR.data.weekly_saving_target),
            }
          : null,
        studentAllowances: (studentAllowR.data ?? []).map((a) => ({
          ...a,
          amount: n(a.amount),
          saved_amount: n(a.saved_amount),
          invested_amount: n(a.invested_amount),
          spending_amount: n(a.spending_amount),
        })) as StudentAllowance[],
        studentReady: !studentSetR.error && !studentAllowR.error,
        studentChallenges: (studentChalR.data ?? []).map((c) => ({
          ...c,
          target_amount: n(c.target_amount),
          progress_amount: n(c.progress_amount),
        })) as StudentChallenge[],
      });
      setHideBalancesFlag(
        Boolean((prefsR.data as { hide_balances?: boolean } | null)?.hide_balances)
      );
      const st = settingsR.data as HouseholdSettings | null;
      setPersonNames(st?.husband_name, st?.wife_name);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const setHousehold = useCallback(
    (hid: string) => {
      localStorage.setItem(HOUSEHOLD_KEY, hid);
      setLoading(true);
      load();
    },
    [load]
  );

  return { data, loading, error, noHousehold, reload: load, setHousehold };
}
