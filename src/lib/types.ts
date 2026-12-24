export type Person = "suami" | "istri" | "bersama";
export type MemberRole = "suami" | "istri" | "anggota";

export interface Household {
  id: string;
  name: string;
  created_by: string;
  created_at: string;
}

export interface HouseholdMember {
  id: string;
  household_id: string;
  user_id: string;
  role: MemberRole;
  display_name: string | null;
  joined_at: string;
  households?: Household | null;
}

export interface Account {
  id: string;
  household_id: string;
  name: string;
  type: "personal" | "joint" | "emergency" | "investment" | "cash" | "ewallet" | "other";
  owner: Person;
  bank: string | null;
  opening_balance: number;
  is_active: boolean;
  balance: number; // dari view account_balances (mata uang rekening)
  /** Mata uang rekening (0010); 'IDR' untuk rekening rupiah. */
  currency: string;
  /** Kurs manual berlabel: 1 unit mata uang = fx_rate IDR (0010). */
  fx_rate: number;
  /** Saldo terkonversi IDR = balance x fx_rate (0010). */
  balance_idr: number;
}

export interface BudgetCategory {
  id: string;
  household_id: string;
  parent_id: string | null;
  name: string;
  icon: string | null;
  color: string | null;
  percentage: number;
  priority: number;
  spending_limit: number | null;
  is_active: boolean;
}

export interface BudgetUsage {
  household_id: string;
  period_id: string;
  period: string;
  category_id: string;
  category_name: string;
  color: string | null;
  icon: string | null;
  percentage: number;
  spending_limit: number | null;
  allocated: number;
  spent: number;
  remaining: number;
  /** Status alokasi PRD §2.3 dari v_budget_usage. */
  allocation_status: "unallocated" | "allocated" | "partially_moved" | "completed";
}

export interface IncomeSource {
  id: string;
  household_id: string;
  name: string;
  recipient: Person;
  kind: "utama" | "sampingan";
  is_active: boolean;
}

export interface Income {
  id: string;
  household_id: string;
  date: string;
  source_name: string;
  income_source_id: string | null;
  /** Snapshot jenis sumber (migrasi 0005): 'sampingan' = pemasukan sampingan. */
  source_kind: "utama" | "sampingan";
  recipient: Person;
  amount: number;
  account_id: string;
  status: "draft" | "confirmed" | "corrected" | "voided";
  transaction_id: string | null;
  note: string | null;
  created_at: string;
}

export interface Transaction {
  id: string;
  household_id: string;
  account_id: string;
  date: string;
  type: string;
  amount: number;
  category_id: string | null;
  actor: Person | null;
  note: string | null;
  ref_type: string | null;
  ref_id: string | null;
  transfer_id: string | null;
  status: "active" | "voided";
  /** Path lampiran bukti di bucket Storage "receipts" (migrasi 0004). */
  attachment_path: string | null;
  created_at: string;
}

export interface MandatoryComponent {
  label: string;
  amount: number;
}

export interface EmergencyFundStatus {
  id: string;
  household_id: string;
  monthly_mandatory_expenses: number;
  multiplier: number;
  target_amount: number;
  account_id: string | null;
  /** Komponen pengeluaran wajib yang dapat dikonfigurasi (migrasi 0006). */
  mandatory_components: MandatoryComponent[];
  balance: number;
  progress_pct: number;
  shortfall: number;
}

export interface EmergencyFundTransaction {
  id: string;
  household_id: string;
  fund_id: string;
  type: "deposit" | "withdrawal";
  amount: number;
  reason: string | null;
  date: string;
  transfer_id: string | null;
  created_at: string;
}

export interface Instrument {
  id: string;
  household_id: string;
  name: string;
  code: string | null;
  asset_type: "saham" | "reksadana" | "emas" | "sbn" | "obligasi" | "kripto" | "lainnya";
  owner: Person;
  platform: string | null;
  unit_label: string;
  nominal_value: number | null;
  /** Konvensi lot per instrumen (saham IDX umumnya 100); null = tidak berlaku. */
  lot_size: number | null;
  /** Nilai pencairan SBN/obligasi — input manual, terpisah dari nominal & nilai pasar. */
  redemption_value: number | null;
  is_active: boolean;
}

export interface PortfolioPosition extends Instrument {
  instrument_id: string;
  units: number;
  cost_basis: number;
  avg_cost: number | null;
  latest_price: number | null;
  price_status: "live" | "delayed" | "last_available" | "manual" | null;
  price_source: string | null;
  price_at: string | null;
  market_value: number | null;
  unrealized_pl: number | null;
}

export interface InvestmentTransaction {
  id: string;
  household_id: string;
  instrument_id: string;
  action: "buy" | "sell" | "fee" | "correction" | "holding_adjustment";
  date: string;
  quantity: number;
  price: number;
  fee: number;
  realized_pl: number | null;
  target_cost_basis: number | null;
  transaction_id: string | null;
  note: string | null;
  created_at: string;
}

export interface InvestmentIncome {
  id: string;
  household_id: string;
  instrument_id: string;
  type: "dividend" | "coupon" | "distribution" | "interest";
  date: string;
  amount: number;
  transaction_id: string | null;
  note: string | null;
  created_at: string;
}

export interface DebtOverview {
  id: string;
  household_id: string;
  creditor: string;
  debt_type: string;
  initial_amount: number;
  interest_rate: number;
  tenor_months: number | null;
  monthly_payment: number | null;
  due_day: number | null;
  start_date: string | null;
  payment_account_id: string | null;
  status: "active" | "paid_off";
  note: string | null;
  paid_principal: number;
  paid_interest: number;
  outstanding: number;
  /** Metode bunga per utang (migrasi 0007). */
  interest_method: "flat" | "efektif" | "anuitas";
}

export interface DebtPayment {
  id: string;
  household_id: string;
  debt_id: string;
  date: string;
  principal_amount: number;
  interest_amount: number;
  transaction_id: string | null;
  note: string | null;
  created_at: string;
}

export interface GoalProgress {
  id: string;
  household_id: string;
  name: string;
  target_amount: number;
  target_date: string | null;
  priority: number;
  source_category_id: string | null;
  account_id: string | null;
  status: "active" | "achieved" | "archived";
  contributed: number;
  progress_pct: number | null;
}

export interface RecurringTransaction {
  id: string;
  household_id: string;
  kind: "income" | "expense" | "sampingan";
  name: string;
  amount: number;
  category_id: string | null;
  account_id: string | null;
  income_source_id: string | null;
  person: Person | null;
  frequency: "weekly" | "monthly" | "yearly";
  next_date: string;
  is_active: boolean;
}

export interface AppNotification {
  id: string;
  household_id: string;
  type: string;
  title: string;
  body: string | null;
  is_read: boolean;
  created_at: string;
}

export interface AuditLog {
  id: string;
  household_id: string | null;
  user_id: string | null;
  table_name: string;
  record_id: string | null;
  action: "insert" | "update" | "delete";
  created_at: string;
}

export interface NetWorth {
  household_id: string;
  accounts_total: number;
  investments_value: number;
  debts_outstanding: number;
  net_worth: number;
  /** Piutang aktif (aset) — migrasi 0010. */
  receivables_outstanding: number;
}

/* ---- Fitur 0010 (perbandingan SAVVR) ---- */

export interface ReceivableOverview {
  id: string;
  household_id: string;
  borrower_name: string;
  amount: number;
  date: string;
  due_date: string | null;
  from_account_id: string;
  note: string | null;
  status: "active" | "paid_off";
  received: number;
  outstanding: number;
}

export interface ReceivablePayment {
  id: string;
  household_id: string;
  receivable_id: string;
  date: string;
  amount: number;
  transaction_id: string | null;
  note: string | null;
  created_at: string;
}

export interface SplitBill {
  id: string;
  household_id: string;
  title: string;
  date: string;
  payer_participant_id: string | null;
  payer_person: Person | null;
  tax_pct: number;
  service_pct: number;
  note: string | null;
  status: "open" | "settled";
  expense_transaction_id: string | null;
  created_at: string;
}

export interface SplitParticipant {
  id: string;
  bill_id: string;
  name: string;
  person: Person | null;
}

export interface SplitItem {
  id: string;
  bill_id: string;
  name: string;
  amount: number;
}

export interface SplitShare {
  id: string;
  bill_id: string;
  item_id: string | null;
  participant_id: string;
  amount: number;
}

export interface SplitSettlement {
  id: string;
  household_id: string;
  bill_id: string;
  participant_id: string;
  date: string;
  amount: number;
  transaction_id: string | null;
  note: string | null;
  created_at: string;
}

export interface EntryReaction {
  id: string;
  household_id: string;
  ref_type: string;
  ref_id: string;
  user_id: string;
  emoji: string;
  created_at: string;
}

export interface HouseholdSettings {
  household_id: string;
  payday_day: number | null;
  husband_name?: string | null;
  wife_name?: string | null;
}

export interface TransferRecord {
  id: string;
  household_id: string;
  from_account_id: string;
  to_account_id: string;
  amount: number;
  date: string;
  note: string | null;
  purpose: "internal" | "emergency" | "goal";
  created_at: string;
}

export interface MarketPrice {
  id: string;
  household_id: string;
  instrument_id: string;
  price: number;
  status: "live" | "delayed" | "last_available" | "manual";
  source: string;
  captured_at: string;
  created_at: string;
}

export interface ImportBatch {
  id: string;
  household_id: string;
  filename: string;
  format_key: string | null;
  account_id: string | null;
  total_rows: number;
  inserted_count: number;
  skipped_count: number;
  failed_count: number;
  created_at: string;
}

/* ---- Mode Pelajar (0014) ---- */

export type StudentSource = "orang_tua" | "usaha" | "beasiswa" | "lainnya";

export interface StudentSettings {
  household_id: string;
  enabled: boolean;
  frequency: "weekly" | "monthly";
  next_allowance_date: string | null;
  pct_tabungan: number;
  pct_investasi: number;
  pct_jajan: number;
  pct_transport: number;
  pct_sekolah: number;
  pct_berbagi: number;
  spending_account_id: string | null;
  savings_account_id: string | null;
  investment_account_id: string | null;
  weekly_saving_target: number | null;
}

export interface StudentAllowance {
  id: string;
  household_id: string;
  date: string;
  source: StudentSource;
  amount: number;
  account_id: string;
  saved_amount: number;
  invested_amount: number;
  spending_amount: number;
  allocation: Record<string, unknown>;
  note: string | null;
  transaction_id: string | null;
  created_at: string;
}

export interface StudentChallenge {
  id: string;
  household_id: string;
  challenge_key: string;
  title: string;
  target_amount: number;
  progress_amount: number;
  started_at: string;
  status: "active" | "completed" | "abandoned";
  completed_at: string | null;
  created_at: string;
}
