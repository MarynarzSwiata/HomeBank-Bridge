import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { ApiError, accountsService, systemService, rulesService, currencyService } from "./src/api";
import { useAuth } from "./src/hooks/useAuth";
import { AuthScreen } from "./src/components/Auth/AuthScreen";
import { AnimatedLogo } from "./src/components/shared/AnimatedLogo";
import { ThemeSwitch, ActionBar } from "./src/components/common";
import { watchSystemTheme } from "./src/utils/theme";
import type {
  Account,
  AccountInput,
  Rule,
  TransactionStatus,
  Category,
  CategoryType,
  Payee,
  Transaction,
  ExportLog,
} from "./src/types";

import { useDataBootstrap } from "./src/hooks";
import {
  TransactionsView,
  TransactionSaveData,
} from "./src/components/transactions";
import { AccountsView } from "./src/components/accounts/AccountsView";
import { CategoriesView } from "./src/components/categories/CategoriesView";
import { PayeesView } from "./src/components/payees/PayeesView";
import { ExportHistoryView } from "./src/components/export/ExportHistoryView";
import { DashboardView } from "./src/components/dashboard/DashboardView";
import { BudgetView } from "./src/components/budget/BudgetView";
import { ReportsView } from "./src/components/reports/ReportsView";
import { ScheduledView } from "./src/components/scheduled/ScheduledView";
import { RulesView } from "./src/components/rules/RulesView";
import { HomeBankImport } from "./src/components/import/HomeBankImport";
import { StatementImport } from "./src/components/import/StatementImport";
import { AutoBackups } from "./src/components/import/AutoBackups";
import { CurrencyRatesEditor } from "./src/components/import/CurrencyRatesEditor";
import { CurrencyRates, EMPTY_RATES } from "./src/utils/currencyUtils";
import { useScheduled } from "./src/hooks/useScheduled";
import {
  PAYMENT_LEXICON,
  PAYMENT_OPTIONS,
  TRANSACTION_TYPES,
  FLOW_TYPE_OPTIONS,
  DATE_FORMATS,
} from "./src/constants";
import SearchableSelect from "./src/components/shared/SearchableSelect";

// Shown in the sidebar, mobile header and changelog; keep in sync with package.json
const APP_VERSION = "2.1";

const INITIAL_CURRENCIES = ["EUR", "USD", "PLN", "GBP", "CHF", "JPY"];

// --- Types & Interfaces ---
// Local types removed (imported from src/types)

// Constants moved to src/constants.ts

// --- Security Utilities ---
/**
 * Sanitizes a string value for CSV export to prevent formula injection (CSV injection).
 * Prefixes cells starting with dangerous characters with a single quote.
 */
// sanitizeCSVField removed

/**
 * Validates and sanitizes amount input to prevent injection and ensure valid numbers.
 */
// sanitizeAmountInput removed (unused in App)

// --- Helper Utilities ---
const parseDateForComparison = (dateStr: string) => {
  if (dateStr && dateStr.includes("-")) {
    const parts = dateStr.split("-");
    if (parts[0].length === 4) return dateStr;
    if (parts.length === 3) return `${parts[2]}-${parts[1]}-${parts[0]}`;
  }
  return dateStr || "";
};

// --- Shared UI Components ---


// SearchableSelect moved to src/components/shared/SearchableSelect.tsx

const App: React.FC = () => {
  // Authentication
  const auth = useAuth();

  const [activeTab, setActiveTab] = useState<
    | "home"
    | "budget"
    | "reports"
    | "scheduled"
    | "rules"
    | "how_to_use"
    | "transactions"
    | "statements"
    | "accounts"
    | "categories"
    | "payees"
    | "export_log"
    | "options"
    | "changelog"
  >("home");

  // Helpers
  const getTodayISO = () => new Date().toISOString().split("T")[0];

  // API Loading & Error States
  const [isSaving, setIsSaving] = useState(false);

  // --- New Hooks Integration ---
  const {
    isBootstrapping,
    bootstrapError,
    refreshAll,
    accounts: accountsHook,
    categories: categoriesHook,
    payees: payeesHook,
    transactions: transactionsHook,
    exportLog: exportLogHook,
  } = useDataBootstrap(auth.isAuthenticated);

  // --- Legacy State (kept for other tabs) ---

  // Currency State - derived from accounts only
  const availableCurrencies = useMemo(() => {
    const accountCurrencies = accountsHook.accounts.map((a) => a.currency);
    return [...new Set(accountCurrencies)].sort();
  }, [accountsHook.accounts]);

  // UI States
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isAnonymized, setIsAnonymized] = useState(true);
  const [isAccountListExpanded, setIsAccountListExpanded] = useState(false);
  const [isTotalValueExpanded, setIsTotalValueExpanded] = useState(false);
  const [isLast30DaysExpanded, setIsLast30DaysExpanded] = useState(false);
  const [dateFormat, setDateFormat] = useState("DD-MM-YYYY");
  const [decimalSeparator, setDecimalSeparator] = useState(",");

  // Options view state
  const [editingCurrency, setEditingCurrency] = useState<string | null>(null);
  const [editCurrencyValue, setEditCurrencyValue] = useState("");
  const [isAddDefaultCurrenciesModalOpen, setIsAddDefaultCurrenciesModalOpen] =
    useState(false);

  // System Modal States
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [isRestoreModalOpen, setIsRestoreModalOpen] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);

  // Transactions filter state (for navigation from account view)
  const [transactionsAccountFilter, setTransactionsAccountFilter] =
    useState("");
  const [isDonateModalOpen, setIsDonateModalOpen] = useState(false);

  // Quick add: mobile "+" button and the home-screen shortcut (/?new=transaction)
  const [pendingNewEntry, setPendingNewEntry] = useState(false);
  const startNewEntry = useCallback(() => {
    setActiveTab("transactions");
    setPendingNewEntry(true);
  }, []);
  const clearPendingNewEntry = useCallback(() => setPendingNewEntry(false), []);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") === "transaction") {
      startNewEntry();
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [startNewEntry]);

  // Follow the device theme while "Auto" is selected
  useEffect(() => watchSystemTheme(), []);

  // App Settings State
  const [appSettings, setAppSettings] = useState<Record<string, string>>({});
  const [isLoadingSettings, setIsLoadingSettings] = useState(false);

  // Sync state with settings
  useEffect(() => {
    if (appSettings.privacy_mode !== undefined) {
      setIsAnonymized(appSettings.privacy_mode === "true");
    }
    if (appSettings.date_format !== undefined) {
      setDateFormat(appSettings.date_format);
    }
  }, [appSettings.privacy_mode, appSettings.date_format]);

  // Reset, restore and .xhb import give accounts new ids: a statement review started before them is dropped
  const [reviewKey, setReviewKey] = useState(0);
  const dropStatementReview = () => setReviewKey((k) => k + 1);

  // Toast State
  const [toasts, setToasts] = useState<
    { id: string; message: string; type: "success" | "error" | "info" }[]
  >([]);

  const showToast = useCallback(
    (message: string, type: "success" | "error" | "info" = "info") => {
      const id = Math.random().toString(36).substring(2, 9);
      setToasts((prev) => [...prev, { id, message, type }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4000);
    },
    []
  );

  // Toasts live in the browser's top layer; re-opening puts them above a modal dialog opened earlier.
  // The loading screen of refreshAll() removes the container, so it is opened again afterwards
  const toastsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = toastsRef.current;
    if (!el?.showPopover) return;
    if (el.matches(":popover-open")) el.hidePopover();
    if (toasts.length) el.showPopover();
  }, [toasts, isBootstrapping]);

  // Legacy form/deletion state removed (moved to View components)

  // --- Helpers ---
  // selectedAccountCurrency removed (legacy state)

  const currencyOptions = useMemo(() => {
    return availableCurrencies.map((c) => ({ id: c, name: c }));
  }, [availableCurrencies]);

  const currencyGroupedLiquidity = useMemo(() => {
    const totals: Record<string, number> = {};
    accountsHook.accounts.forEach((acc) => {
      totals[acc.currency] =
        (totals[acc.currency] || 0) + (acc.current_balance || 0);
    });
    return Object.entries(totals);
  }, [accountsHook.accounts]);

  const last30DaysStats = useMemo(() => {
    const now = new Date();
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(now.getDate() - 30);
    const thresholdISO = thirtyDaysAgo.toISOString().split("T")[0];

    const stats: Record<string, { income: number; expense: number }> = {};

    // Account currency mapping
    const accountMap = new Map<number, string>();
    accountsHook.accounts.forEach((a) => accountMap.set(a.id, a.currency));

    transactionsHook.transactions.forEach((t) => {
      const tCompDate = parseDateForComparison(t.date);
      if (tCompDate >= thresholdISO) {
        const cur = accountMap.get(t.account_id) || "???";
        if (!stats[cur]) stats[cur] = { income: 0, expense: 0 };

        if (t.amount > 0) {
          stats[cur].income += t.amount;
        } else if (t.amount < 0) {
          stats[cur].expense += Math.abs(t.amount);
        }
      }
    });

    return Object.entries(stats);
  }, [transactionsHook.transactions, accountsHook.accounts]);

  const formatDateForExport = (isoDate: string) => {
    if (!isoDate) return "";
    const parts = isoDate.split("-");
    if (parts.length !== 3) return isoDate;
    const [y, m, d] = parts;
    switch (dateFormat) {
      case "DD-MM-YYYY":
        return `${d}-${m}-${y}`;
      case "MM-DD-YYYY":
        return `${m}-${d}-${y}`;
      case "YYYY-MM-DD":
        return isoDate;
      default:
        return `${d}-${m}-${y}`;
    }
  };

  // Load app settings on bootstrap
  useEffect(() => {
    if (auth.isAuthenticated) {
      setIsLoadingSettings(true);
      systemService
        .getSettings()
        .then((settings) => setAppSettings(settings))
        .catch((err) => console.error("Failed to load settings:", err))
        .finally(() => setIsLoadingSettings(false));
    }
  }, [auth.isAuthenticated]);

  // Toggle registration setting
  const toggleRegistration = useCallback(async () => {
    const newValue =
      appSettings.allow_registration === "true" ? "false" : "true";
    try {
      await systemService.updateSetting("allow_registration", newValue);
      setAppSettings((prev) => ({ ...prev, allow_registration: newValue }));
      showToast(
        newValue === "true" ? "Registration enabled" : "Registration disabled",
        "success"
      );
    } catch (err) {
      showToast("Failed to update setting", "error");
    }
  }, [appSettings.allow_registration, showToast]);

  const toggleAnonymize = useCallback(async () => {
    const newValue = !isAnonymized;
    setIsAnonymized(newValue); // Optimistic update
    try {
      await systemService.updateSetting("privacy_mode", String(newValue));
      setAppSettings((prev) => ({ ...prev, privacy_mode: String(newValue) }));
    } catch (err) {
      console.error("Failed to save privacy setting:", err);
      // Revert on error if needed, but usually minor enough to skip revert
    }
  }, [isAnonymized]);

  const updateDateFormat = useCallback(async (newFormat: string) => {
    setDateFormat(newFormat);
    try {
      await systemService.updateSetting("date_format", newFormat);
      setAppSettings((prev) => ({ ...prev, date_format: newFormat }));
    } catch (err) {
      console.error("Failed to save date format:", err);
    }
  }, []);

  const handleSaveTransaction = useCallback(
    async (data: TransactionSaveData): Promise<boolean> => {
      let result = false;
      if (data.editingId) {
        const success = await transactionsHook.updateTransaction(
          data.editingId,
          {
            accountId: data.accountId,
            amount: data.amount,
            date: data.date,
            payee: data.payee,
            memo: data.memo,
            categoryId: data.categoryId,
            paymentType: data.paymentType,
            targetAccountId: data.targetAccountId,
            targetAmount: data.targetAmount,
            tags: data.tags,
          }
        );
        if (success) {
          await Promise.all([
            accountsHook.refresh(),
            categoriesHook.refresh(),
            payeesHook.refresh(),
          ]).catch(() => {});
          showToast("Transaction updated successfully", "success");
        } else {
          showToast(transactionsHook.error || "Failed to update transaction", "error");
        }
        result = success;
      } else {
        const res = await transactionsHook.createTransaction({
          type: data.type,
          accountId: data.accountId,
          amount: data.amount,
          date: data.date,
          payee: data.payee,
          memo: data.memo,
          categoryId: data.categoryId,
          paymentType: data.paymentType,
          targetAccountId: data.targetAccountId,
          targetAmount: data.targetAmount,
          tags: data.tags,
        });
        if (res) {
          await Promise.all([
            accountsHook.refresh(),
            categoriesHook.refresh(),
            payeesHook.refresh(),
          ]).catch(() => {});
          showToast("Transaction created successfully", "success");
        } else {
          showToast(transactionsHook.error || "Failed to create transaction", "error");
        }
        result = res !== null;
      }
      return result;
    },
    [transactionsHook, accountsHook, categoriesHook, payeesHook, showToast]
  );

  const handleDeleteTransaction = useCallback(
    async (id: number): Promise<boolean> => {
      const success = await transactionsHook.deleteTransaction(id);
      if (success) {
        await Promise.all([
          accountsHook.refresh(),
          categoriesHook.refresh(),
          payeesHook.refresh(),
        ]).catch(() => {});
        showToast("Transaction deleted successfully", "success");
      } else {
        showToast(transactionsHook.error || "Failed to delete transaction", "error");
      }
      return success;
    },
    [transactionsHook, accountsHook, categoriesHook, payeesHook, showToast]
  );

  const handleSetTransactionStatus = useCallback(
    async (ids: number[], status: TransactionStatus): Promise<boolean> => {
      const success = await transactionsHook.setStatus(ids, status);
      if (success) {
        // Reconciled/cleared balances depend on status
        await accountsHook.refresh().catch(() => {});
      } else {
        showToast(transactionsHook.error || "Failed to update status", "error");
      }
      return success;
    },
    [transactionsHook, accountsHook, showToast]
  );

  const handleCreateAccount = useCallback(async (data: AccountInput) => {
    const id = await accountsHook.createAccount(data);
    if (id) {
      showToast(`Account "${data.name}" created successfully`, "success");
    } else {
      showToast(accountsHook.error || "Failed to create account", "error");
    }
    return id;
  }, [accountsHook, showToast]);

  const handleUpdateAccount = useCallback(async (id: number, data: Partial<AccountInput>) => {
    const success = await accountsHook.updateAccount(id, data);
    if (success) {
      showToast("Account updated successfully", "success");
    } else {
      showToast(accountsHook.error || "Failed to update account", "error");
    }
    return success;
  }, [accountsHook, showToast]);

  const handleDeleteAccount = useCallback(async (id: number) => {
    const success = await accountsHook.deleteAccount(id);
    if (success) {
      showToast("Account deleted successfully", "success");
    } else {
      showToast(accountsHook.error || "Failed to delete account", "error");
    }
    return success;
  }, [accountsHook, showToast]);

  const handleCreateCategory = useCallback(async (data: { name: string; type: CategoryType; parentId?: number | null }) => {
    const id = await categoriesHook.createCategory(data);
    if (id) {
      showToast(`Category "${data.name}" created successfully`, "success");
    } else {
      showToast(categoriesHook.error || "Failed to create category", "error");
    }
    return id;
  }, [categoriesHook, showToast]);

  const handleUpdateCategory = useCallback(async (id: number, data: { name?: string; type?: CategoryType; parentId?: number | null }) => {
    const success = await categoriesHook.updateCategory(id, data);
    if (success) {
      showToast("Category updated successfully", "success");
    } else {
      showToast(categoriesHook.error || "Failed to update category", "error");
    }
    return success;
  }, [categoriesHook, showToast]);

  const handleDeleteCategory = useCallback(async (id: number) => {
    const success = await categoriesHook.deleteCategory(id);
    if (success) {
      showToast("Category deleted successfully", "success");
    } else {
      showToast(categoriesHook.error || "Failed to delete category", "error");
    }
    return success;
  }, [categoriesHook, showToast]);

  const handleCreatePayee = useCallback(async (data: { name: string; categoryId?: number | null }) => {
    const id = await payeesHook.createPayee(data);
    if (id) {
      showToast(`Payee "${data.name}" created successfully`, "success");
    } else {
      showToast(payeesHook.error || "Failed to create payee", "error");
    }
    return id;
  }, [payeesHook, showToast]);

  const handleUpdatePayee = useCallback(async (id: number, data: { name?: string; categoryId?: number | null }) => {
    const success = await payeesHook.updatePayee(id, data);
    if (success) {
      showToast("Payee updated successfully", "success");
    } else {
      showToast(payeesHook.error || "Failed to update payee", "error");
    }
    return success;
  }, [payeesHook, showToast]);

  const handleDeletePayee = useCallback(async (id: number) => {
    const success = await payeesHook.deletePayee(id);
    if (success) {
      showToast("Payee deleted successfully", "success");
    } else {
      showToast(payeesHook.error || "Failed to delete payee", "error");
    }
    return success;
  }, [payeesHook, showToast]);

  const handleRefreshTransactions = useCallback(async () => {
    await Promise.all([
      transactionsHook.refresh(),
      accountsHook.refresh(),
      categoriesHook.refresh(),
      payeesHook.refresh(),
      exportLogHook.refresh(),
    ]).catch(() => {});
  }, [transactionsHook, accountsHook, categoriesHook, payeesHook, exportLogHook]);

  // Scheduled transactions: posting creates real entries, so refresh the ledger afterwards
  const scheduled = useScheduled(handleRefreshTransactions);
  const refreshScheduled = scheduled.refresh;
  useEffect(() => {
    if (auth.isAuthenticated && (activeTab === "home" || activeTab === "scheduled" || activeTab === "transactions")) {
      refreshScheduled();
    }
  }, [auth.isAuthenticated, activeTab, refreshScheduled]);

  // Exchange rates for totals converted to the base currency
  const [rates, setRates] = useState<CurrencyRates>(EMPTY_RATES);
  const refreshRates = useCallback(async () => {
    try {
      setRates(await currencyService.get());
    } catch (err) {
      console.error("Failed to load exchange rates:", err);
    }
  }, []);
  useEffect(() => {
    if (auth.isAuthenticated) refreshRates();
  }, [auth.isAuthenticated, refreshRates]);
  const saveRates = useCallback(async (base: string, newRates: Record<string, number>) => {
    try {
      await currencyService.save(base, newRates);
      await refreshRates();
      showToast("Exchange rates saved", "success");
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to save exchange rates", "error");
      return false;
    }
  }, [refreshRates, showToast]);

  // Assignment rules: used by the entry form and managed in the Rules tab
  const [rules, setRules] = useState<Rule[]>([]);
  const refreshRules = useCallback(async () => {
    try {
      setRules(await rulesService.getAll());
    } catch (err) {
      console.error("Failed to load rules:", err);
    }
  }, []);
  useEffect(() => {
    if (auth.isAuthenticated && activeTab === "transactions") refreshRules();
  }, [auth.isAuthenticated, activeTab, refreshRules]);

  // Refresh effect removed (handled by useDataBootstrap)

  // flatCategories removed (moved to CategoriesView)

  // --- Logic Handlers ---

  const viewAccountHistory = (accId: number) => {
    // Set filter for TransactionsView instead of fetching filtered data from backend
    setTransactionsAccountFilter(String(accId));
    setActiveTab("transactions");
  };

  const startRenameCurrency = (cur: string) => {
    setEditingCurrency(cur);
    setEditCurrencyValue(cur);
  };

  const applyCurrencyRename = async (oldCur: string, newCur: string) => {
    const cleanNew = newCur.toUpperCase().trim();
    if (!cleanNew || cleanNew === oldCur) {
      setEditingCurrency(null);
      return;
    }

    try {
      setIsSaving(true);
      await accountsService.renameCurrency(oldCur, cleanNew);
      // Refresh data from backend to sync - this will update availableCurrencies via useMemo
      await handleRefreshTransactions();
      showToast(`Successfully renamed ${oldCur} to ${cleanNew}`, "success");
    } catch (err) {
      console.error("Failed to rename currency:", err);
      showToast("Failed to rename currency. Please check console.", "error");
    } finally {
      setIsSaving(false);
      setEditingCurrency(null);
    }
  };

  const handleBackup = async () => {
    try {
      showToast("Preparing database snapshot...", "info");
      await systemService.backup();
      showToast("Backup successful!", "success");
    } catch (err) {
      showToast("Backup failed: " + err.message, "error");
    }
  };

  const handleReset = async (withBackup: boolean) => {
    if (withBackup) {
      await handleBackup();
    }

    try {
      setIsSaving(true);
      await systemService.reset();
      dropStatementReview();
      await refreshAll();
      setIsResetModalOpen(false);
      showToast("System successfully reset to factory defaults.", "success");
    } catch (err) {
      showToast("Reset failed: " + err.message, "error");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRestore = async () => {
    if (!restoreFile) return;

    try {
      setIsSaving(true);
      await systemService.restore(restoreFile);
      dropStatementReview();
      await refreshAll();
      setIsRestoreModalOpen(false);
      setRestoreFile(null);
      showToast("Database restored successfully!", "success");
    } catch (err) {
      showToast("Restore failed: " + err.message, "error");
    } finally {
      setIsSaving(false);
    }
  };

  // Logic Handlers for Views moved to components

  // handleDeleteConfirmed removed (moved to View components)

  // --- Reset Forms ---
  // --- Reset Forms ---

  // Legacy form handlers removed (moved to View components)

  // --- Import Logic ---
  // handleFileImport removed (Import logic moved to Views/Phase 7)
  // handleFileImport fully removed

  // executeImport removed

  // --- CSV Downloads ---
  // local triggerDownload removed (imported from utils)

  // Export functions removed (moved to View components) but reDownloadManifest is kept for logs
  // Export functions removed (moved to View components)

  // --- Nav Helpers ---

  // --- Nav Helpers ---
  const NavItem = ({
    id,
    icon,
    label,
  }: {
    id: string;
    icon: string;
    label: string;
  }) => (
    <button
      onClick={() => setActiveTab(id as any)}
      className={`shrink-0 min-w-[3.75rem] flex flex-col items-center gap-1.5 transition-all duration-300 ${
        activeTab === id
          ? "text-indigo-400 scale-110 font-black"
          : "text-slate-500"
      }`}
    >
      <svg
        className="w-8 h-8"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2.5"
          d={icon}
        />
      </svg>
      <span className="text-[9px] font-black uppercase tracking-tighter">
        {label}
      </span>
    </button>
  );

  // parentCategoryOptions logic moved to CategoriesView

  // Auth loading state
  if (auth.isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100 font-sans">
        <div className="text-center space-y-8">
          <div className="flex justify-center scale-150 mb-10">
            <AnimatedLogo />
          </div>
          <h2 className="text-[10px] md:text-sm font-black uppercase tracking-[0.3em] md:tracking-[0.8em] animate-pulse text-indigo-400">
            Checking Authentication...
          </h2>
          <div className="flex justify-center">
            <div className="w-8 h-8 border-4 border-indigo-500/30 border-t-indigo-500 rounded-full animate-spin"></div>
          </div>
        </div>
      </div>
    );
  }

  // Auth screen (not authenticated) - block access if not authenticated OR if authStatus is unavailable
  if (!auth.isAuthenticated) {
    // If authStatus is null (backend unavailable), show connection error
    if (!auth.authStatus) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100 font-sans p-8">
          <div className="text-center space-y-8 max-w-lg">
            <div className="scale-150 mb-8">
              <AnimatedLogo />
            </div>
            <div className="bg-rose-500/10 border-2 border-rose-500/50 rounded-3xl p-8 space-y-4">
              <svg
                className="w-16 h-16 text-rose-500 mx-auto"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2.5"
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                />
              </svg>
              <h2 className="text-xl font-black uppercase tracking-wide text-rose-400">
                Connection Failed
              </h2>
              <p className="text-slate-400 text-sm font-medium leading-relaxed">
                {auth.error || "Unable to connect to authentication server"}
              </p>
            </div>
            <button
              onClick={() => auth.checkAuth()}
              className="mt-6 py-4 px-8 bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl font-black uppercase tracking-[0.3em] text-[10px] shadow-xl shadow-indigo-600/20 transition-all active:scale-95 hover:text-white"
            >
              Retry Connection
            </button>
          </div>
        </div>
      );
    }

    // Normal auth screen with login/register
    return (
      <AuthScreen
        hasUsers={auth.authStatus.hasUsers}
        registrationAllowed={auth.authStatus.registrationAllowed}
        onLogin={auth.login}
        onRegister={auth.register}
        isLoading={auth.isLoading}
        error={auth.error}
        onClearError={auth.clearError}
      />
    );
  }

  if (isBootstrapping)
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100 font-sans">
        <div className="text-center space-y-8">
          <div className="flex justify-center scale-150 mb-10">
            <AnimatedLogo />
          </div>
          <h2 className="text-[10px] md:text-sm font-black uppercase tracking-[0.3em] md:tracking-[0.8em] animate-pulse text-indigo-400">
            Initializing System...
          </h2>
          <div className="flex justify-center">
            <div className="w-8 h-8 border-4 border-indigo-500/30 border-t-indigo-500 rounded-full animate-spin"></div>
          </div>
        </div>
      </div>
    );

  if (bootstrapError)
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100 font-sans p-8">
        <div className="text-center space-y-8 max-w-lg">
          <div className="flex justify-center scale-150 mb-10">
            <AnimatedLogo />
          </div>
          <div className="bg-rose-500/10 border-2 border-rose-500/50 rounded-3xl p-8 space-y-4">
            <svg
              className="w-16 h-16 text-rose-500 mx-auto"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2.5"
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
            <h2 className="text-xl font-black uppercase tracking-wide text-rose-400">
              Connection Failed
            </h2>
            <p className="text-slate-400 text-sm font-medium leading-relaxed">
              {bootstrapError}
            </p>
            <div className="pt-4 space-y-2">
              <p className="text-xs text-slate-500">check backend logs</p>
            </div>
            <button
              onClick={() => refreshAll()}
              className="mt-6 py-4 px-8 bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl font-black uppercase tracking-[0.3em] text-[10px] shadow-xl shadow-indigo-600/20 transition-all active:scale-95 hover:text-white"
            >
              Retry Connection
            </button>
          </div>
        </div>
      </div>
    );

  return (
    <div className="h-screen h-[100dvh] overflow-hidden bg-slate-950 text-slate-100 flex flex-col md:flex-row font-sans">
      <aside
        className={`hidden md:flex flex-col shrink-0 bg-slate-900 border-slate-800 transition-all duration-300 overflow-hidden ${
          isSidebarOpen ? "w-64 border-r" : "w-0 border-r-0"
        }`}
      >
        <div className="w-64 flex flex-col h-full px-3.5 py-5">
          <div className="flex items-center gap-2.5 px-2 pb-5">
            <AnimatedLogo />
            <div className="flex flex-col min-w-0 flex-1">
              <span className="text-sm font-semibold text-slate-100 truncate">HomeBank Bridge</span>
              <span className="text-xs text-slate-600">Personal finances</span>
            </div>
            <button
              onClick={() => setIsSidebarOpen(false)}
              className="w-9 h-9 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-100 hover:bg-slate-950"
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
              </svg>
            </button>
          </div>

          <nav aria-label="Main" className="flex-1 flex flex-col gap-0.5 overflow-y-auto no-scrollbar">
            {[
            { id: "home", icon: "M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6", label: "Overview" },
            {
              id: "how_to_use",
              icon: "M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
              label: "How to use",
            },
            { id: "transactions", icon: "M12 4v16m8-8H4", label: "Transactions" },
            { id: "statements", icon: "M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-8l-4-4m0 0L8 8m4-4v12", label: "Import statements" },
            {
              id: "accounts",
              icon: "M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z",
              label: "Accounts",
            },
            { id: "scheduled", icon: "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z", label: "Templates" },
            { id: "rules", icon: "M13 10V3L4 14h7v7l9-11h-7z", label: "Rules" },
            { id: "budget", icon: "M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z", label: "Budget" },
            { id: "reports", icon: "M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z", label: "Reports" },
            {
              id: "categories",
              icon: "M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z",
              label: "Categories",
            },
            {
              id: "payees",
              icon: "M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2m16-10a4 4 0 11-8 0 4 4 0 018 0z",
              label: "Payees",
            },
            {
              id: "export_log",
              icon: "M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z",
              label: "Export history",
            },
            {
              id: "options",
              icon: "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z",
              label: "Settings",
            },
            {
              id: "changelog",
              icon: "M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z",
              label: "What's new",
            },
].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                aria-current={activeTab === tab.id ? "page" : undefined}
                className={`w-full flex items-center gap-2.5 min-h-[40px] px-2.5 rounded-lg text-sm font-medium transition-colors ${
                  activeTab === tab.id
                    ? "bg-indigo-50 text-indigo-400"
                    : "text-slate-300 hover:text-slate-100 hover:bg-slate-950"
                }`}
              >
                <svg className="w-[18px] h-[18px] shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" d={tab.icon} />
                </svg>
                <span className="flex-1 text-left">{tab.label}</span>
                {tab.id === "changelog" && (
                  <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-indigo-950 text-indigo-400">v{APP_VERSION}</span>
                )}
              </button>
            ))}
          </nav>

          <div className="border-t border-slate-800 pt-3 mt-3 flex flex-col gap-1">
            <label className="flex items-center justify-between gap-3 min-h-[40px] px-2.5 rounded-lg text-sm text-slate-300 cursor-pointer hover:bg-slate-950">
              <span>Hide amounts</span>
              <button
                type="button"
                role="switch"
                aria-checked={isAnonymized}
                aria-label="Hide amounts"
                onClick={toggleAnonymize}
                className={`w-9 h-5 rounded-full relative transition-colors ${isAnonymized ? "bg-indigo-600" : "bg-slate-700"}`}
              >
                <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-all ${isAnonymized ? "left-[18px]" : "left-0.5"}`} />
              </button>
            </label>
            <ThemeSwitch className="mx-2.5" />
            <div className="flex items-center gap-2.5 px-2.5 pt-2">
              <div className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-xs font-semibold text-slate-300 uppercase">
                {(auth.user?.username || "?").slice(0, 2)}
              </div>
              <div className="flex flex-col flex-1 min-w-0">
                <span className="text-[13px] font-medium text-slate-100 truncate">{auth.user?.username || "User"}</span>
                <button onClick={() => setActiveTab("changelog")} className="text-xs text-slate-600 hover:text-indigo-400 text-left">
                  Version {APP_VERSION}
                </button>
              </div>
              <button
                onClick={() => auth.logout()}
                className="w-9 h-9 flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-500 hover:bg-slate-950"
                title="Log out"
                aria-label="Log out"
              >
                <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                </svg>
              </button>
            </div>
            <div className="flex gap-3 px-2.5 pt-1 text-xs text-slate-600">
              <a href="https://github.com/MarynarzSwiata/HomeBank-Bridge" target="_blank" rel="noopener noreferrer" className="hover:text-indigo-400">GitHub</a>
              <button onClick={() => setIsDonateModalOpen(true)} className="hover:text-indigo-400">Donate</button>
            </div>
          </div>
        </div>
      </aside>

      <main className="flex-1 min-h-0 flex flex-col h-full overflow-hidden relative">
        {/* Desktop Sidebar Toggle (Open) */}
        {!isSidebarOpen && (
          <button
            onClick={() => setIsSidebarOpen(true)}
            className="hidden md:flex absolute top-10 left-10 z-[150] p-4 bg-slate-900 backdrop-blur-xl border border-slate-800 text-indigo-400 rounded-2xl hover:bg-indigo-600 hover:text-white transition-all shadow-2xl active:scale-95 group animate-in fade-in slide-in-from-left-4"
          >
            <svg
              className="w-6 h-6 transition-transform group-hover:scale-110"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2.5"
                d="M13 5l7 7-7 7M5 5l7 7-7 7"
              />
            </svg>
          </button>
        )}



        <header className="md:hidden flex justify-between items-center p-6 border-b border-slate-900 bg-slate-900 backdrop-blur-2xl sticky top-0 z-[100]">
          <div className="flex items-center gap-3">
            <AnimatedLogo />
            <div className="flex flex-col gap-0.5">
              <h1 className="font-black text-lg tracking-[-0.05em] uppercase text-slate-100 leading-none">
                HomeBank Bridge
              </h1>
              <button
                onClick={() => setActiveTab("changelog")}
                className="text-[9px] font-black uppercase tracking-widest text-indigo-400 self-start hover:text-slate-100 transition-colors animate-pulse"
              >
                Version {APP_VERSION}
              </button>
            </div>
          </div>
          <button
            onClick={auth.logout}
            className="p-3 bg-slate-800 text-slate-400 rounded-xl hover:bg-rose-600 hover:text-white transition-all active:scale-95"
            title="Logout"
          >
            <svg
              className="w-6 h-6"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2.5"
                d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
              />
            </svg>
          </button>
        </header>

        <section className="flex-1 overflow-y-auto p-4 md:p-14 space-y-16 no-scrollbar pb-32 md:pb-14">
          {activeTab === "changelog" && (
            <div className="animate-in fade-in slide-in-from-bottom-8 duration-700 space-y-6 max-w-4xl mx-auto">
              <div className="space-y-1">
                <h2 className="text-2xl font-semibold tracking-tight text-slate-100">
                  What's new
                </h2>
                <p className="text-sm text-slate-500">
                  Changes in each version of HomeBank Bridge.
                </p>
              </div>

              <div className="space-y-12">
                <div className="relative pl-12 border-l-2 border-indigo-500/30">
                  <div className="absolute -left-[11px] top-0 w-5 h-5 rounded-full bg-indigo-500 shadow-lg shadow-indigo-500/40"></div>
                  <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-6">
                    <div className="flex justify-between items-baseline">
                      <h3 className="text-lg font-semibold text-slate-100">
                        Version 2.1
                      </h3>
                      <span className="text-xs font-medium text-indigo-400 bg-indigo-600/10 px-2.5 py-1 rounded-full">
                        Safety & mobile
                      </span>
                    </div>
                    <p className="text-slate-400 text-sm leading-relaxed pb-4 border-b border-slate-800">
                      Automatic backups, a home-screen app for your phone and a consistent look.
                    </p>
                    <ul className="space-y-4 text-sm text-slate-300">
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">Automatic backups:</strong>{" "}
                          The server saves a copy of all data every day (last 14 days) and before every restore, reset or HomeBank import. Settings → Automatic backups lets you download or restore any of them.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">Install on your phone:</strong>{" "}
                          Add the app to your home screen: it opens full screen with its own icon, with a "New transaction" shortcut and a round + button on every mobile screen.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">Consistent look:</strong>{" "}
                          Settings, help, budget, reports, templates and rules now match the rest of the app in both themes.
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>
                <div className="relative pl-12 border-l-2 border-indigo-500/30">
                  <div className="absolute -left-[11px] top-0 w-5 h-5 rounded-full bg-indigo-500 shadow-lg shadow-indigo-500/40"></div>
                  <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-6">
                    <div className="flex justify-between items-baseline">
                      <h3 className="text-2xl font-black text-slate-100">
                        Version 2.0
                      </h3>
                      <span className="text-[10px] font-black text-indigo-400 bg-indigo-600/10 px-3 py-1 rounded-full">
                        HomeBank replacement
                      </span>
                    </div>
                    <p className="text-slate-400 text-sm leading-relaxed pb-4 border-b border-slate-800">
                      Brings the app close to HomeBank desktop and gives it a new look.
                    </p>
                    <ul className="space-y-4 text-sm text-slate-300">
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">Import & export HomeBank (.xhb):</strong>{" "}
                          Move your whole HomeBank file in (accounts, categories, payees, transactions, budgets, templates, rules) and export everything back to a file HomeBank desktop opens.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">Overview dashboard:</strong>{" "}
                          Income, expense, balance and net worth for a chosen period, top spending, income vs expense for 6 months and account totals.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">Budget & reports:</strong>{" "}
                          Monthly budget per category with budget vs actual; reports by category, payee, month or tag; balance over time chart.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">Templates & scheduled entries:</strong>{" "}
                          Fill the entry form from a template; post or skip recurring entries (nothing is posted automatically).
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">Tags & assignment rules:</strong>{" "}
                          Tag any entry; rules set category, payment and tags from the payee or memo.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">HomeBank accounts:</strong>{" "}
                          Transaction status (cleared / reconciled), account types, closed accounts, reconciled / today / future balances, account options and exchange rates.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">New look:</strong>{" "}
                          Calmer light design, a dark theme (Light / Dark / Auto), page headers, and forms in a side panel.
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>
                <div className="relative pl-12 border-l-2 border-indigo-500/30">
                  <div className="absolute -left-[11px] top-0 w-5 h-5 rounded-full bg-indigo-500 shadow-lg shadow-indigo-500/40"></div>
                  <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-6">
                    <div className="flex justify-between items-baseline">
                      <h3 className="text-lg font-semibold text-slate-100">
                        Version 1.0.3
                      </h3>
                      <span className="text-xs font-medium text-indigo-400 bg-indigo-600/10 px-2.5 py-1 rounded-full">
                        UX & Persistence
                      </span>
                    </div>
                    <p className="text-slate-400 text-sm leading-relaxed pb-4 border-b border-slate-800">
                      Duplication features, notifications, and persistent settings.
                    </p>
                    <ul className="space-y-4 text-sm text-slate-300">
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Transaction Duplication:
                          </strong>{" "}
                          Instantly clone records using the new duplicate button in ledger actions.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Multi-Entry Mode:
                          </strong>{" "}
                          New "Save & add another" button keeps form data populated for rapid sequential logging.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Toast Notifications:
                          </strong>{" "}
                          Visual feedback for every data change, including success confirmations and detailed error reporting.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Persistent State:
                          </strong>{" "}
                          Global settings (Privacy Mode, Date Format) are now saved to the backend, surviving refreshes and re-logins.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Validation Fix:
                          </strong>{" "}
                          Solved a major engine flaw that caused the app to crash during category creation due to strict parent-child validation.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Export Tracking:
                          </strong>{" "}
                          Visual indicators for transactions already included in a manifest log.
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="relative pl-12 border-l-2 border-emerald-500/30">
                  <div className="absolute -left-[11px] top-0 w-5 h-5 rounded-full bg-emerald-500 shadow-lg shadow-emerald-500/40"></div>
                  <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-6">
                    <div className="flex justify-between items-baseline">
                      <h3 className="text-lg font-semibold text-slate-100">
                        Version 1.0.2
                      </h3>
                      <span className="text-xs font-medium text-emerald-400 bg-emerald-600/10 px-2.5 py-1 rounded-full">
                        Security & Stability
                      </span>
                    </div>
                    <p className="text-slate-400 text-sm leading-relaxed pb-4 border-b border-slate-800">
                      Hardened registration enforcement and resolved IDE configuration issues.
                    </p>
                    <ul className="space-y-4 text-sm text-slate-300">
                      <li className="flex gap-4">
                        <span className="text-emerald-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Registration Shield:
                          </strong>{" "}
                          Strict backend enforcement of registration settings to prevent unauthorized account creation via API.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-emerald-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            TypeScript Guard:
                          </strong>{" "}
                          Resolved project-wide type definition errors for Node and Vite, ensuring a stable development environment.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-emerald-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Dependency Sync:
                          </strong>{" "}
                          Fixed missing package states in both root and backend ecosystems.
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="relative pl-12 border-l-2 border-slate-800/50">
                  <div className="absolute -left-[11px] top-0 w-5 h-5 rounded-full bg-slate-800 shadow-lg shadow-slate-800/40"></div>
                  <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-6">
                    <div className="flex justify-between items-baseline">
                      <h3 className="text-lg font-semibold text-slate-100">
                        Version 1.0.1
                      </h3>
                      <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest bg-slate-800/40 px-3 py-1 rounded-full">
                        Performance & Stats Update
                      </span>
                    </div>
                    <p className="text-slate-400 text-sm leading-relaxed pb-4 border-b border-slate-800">
                      Optimized for scale and deeper insights into your
                      taxonomy.
                    </p>
                    <ul className="space-y-4 text-sm text-slate-300">
                      <li className="flex gap-4">
                        <span className="text-slate-500 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Taxonomy Balances:
                          </strong>{" "}
                          Real-time balance calculations for all categories,
                          with recursive summing for hierarchical parents.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-slate-500 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Import Engine XL:
                          </strong>{" "}
                          Fixed 500 errors and payload limits; optimized
                          duplicate detection with batch processing for massive
                          CSV files.
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>

                <div className="relative pl-12 border-l-2 border-indigo-600/30">
                  <div className="absolute -left-[11px] top-0 w-5 h-5 rounded-full bg-indigo-600 shadow-lg shadow-indigo-600/40"></div>
                  <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-6">
                    <div className="flex justify-between items-baseline">
                      <h3 className="text-lg font-semibold text-slate-100">
                        Version 1.0.0
                      </h3>
                      <span className="text-xs font-medium text-indigo-400 bg-indigo-600/10 px-2.5 py-1 rounded-full">
                        Initial Stable
                      </span>
                    </div>
                    <p className="text-slate-400 text-sm leading-relaxed pb-4 border-b border-slate-800">
                      The birth of the Bridge. A modern toolkit for minimalist
                      financial logging.
                    </p>
                    <ul className="space-y-4 text-sm text-slate-300">
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Smart Manifest:
                          </strong>{" "}
                          Intelligent payee prediction system based on
                          historical records.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Vault Management:
                          </strong>{" "}
                          Real-time liquidity tracking across multiple bank
                          accounts and currencies.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Taxonomy Leveling:
                          </strong>{" "}
                          Hierarchical category structures with parent/child
                          support.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">
                            Dual-Record Transfers:
                          </strong>{" "}
                          Linked atomic operations between accounts.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">Export Engine:</strong>{" "}
                          Native HomeBank CSV compatibility with transaction
                          bundling.
                        </span>
                      </li>
                      <li className="flex gap-4">
                        <span className="text-indigo-400 font-black">★</span>
                        <span>
                          <strong className="text-slate-100">SQLite Core:</strong>{" "}
                          In-browser high-performance relational database.
                        </span>
                      </li>
                    </ul>
                  </div>
                </div>
              </div>

              <div className="text-center">
                <button
                  onClick={() => setActiveTab("how_to_use")}
                  className="px-10 min-h-[44px] py-2.5 bg-slate-800 text-slate-300 hover:text-slate-100 rounded-xl font-semibold text-sm transition-all"
                >
                  Return to Documentation
                </button>
              </div>
            </div>
          )}

          {activeTab === "home" && (
            <DashboardView
              accounts={accountsHook.accounts}
              transactions={transactionsHook.transactions}
              categories={categoriesHook.categories}
              isAnonymized={isAnonymized}
              onOpenAccount={viewAccountHistory}
              onAddTransaction={() => setActiveTab("transactions")}
              onOpenGuide={() => setActiveTab("how_to_use")}
              scheduled={scheduled}
              dateFormat={dateFormat}
              onOpenScheduled={() => setActiveTab("scheduled")}
              rates={rates}
            />
          )}

          {activeTab === "scheduled" && (
            <ScheduledView
              scheduled={scheduled}
              accounts={accountsHook.accounts}
              categories={categoriesHook.categories}
              payees={payeesHook.payees}
              dateFormat={dateFormat}
              isAnonymized={isAnonymized}
            />
          )}

          {activeTab === "rules" && (
            <RulesView
              rules={rules}
              categories={categoriesHook.categories}
              onChanged={refreshRules}
              onTransactionsChanged={handleRefreshTransactions}
            />
          )}

          {activeTab === "budget" && (
            <div className="space-y-6">
              <ActionBar title="Budget" subtitle="Planned vs actual spending per category" />
              <BudgetView
                accounts={accountsHook.accounts}
                transactions={transactionsHook.transactions}
                categories={categoriesHook.categories}
                isAnonymized={isAnonymized}
              />
            </div>
          )}

          {activeTab === "reports" && (
            <div className="space-y-6">
              <ActionBar title="Reports" subtitle="Totals by category, payee, month or tag, and balance over time" />
              <ReportsView
                accounts={accountsHook.accounts}
                transactions={transactionsHook.transactions}
                categories={categoriesHook.categories}
                isAnonymized={isAnonymized}
                rates={rates}
              />
            </div>
          )}

          {activeTab === "how_to_use" && (
            <div className="animate-in fade-in slide-in-from-bottom-8 duration-700 space-y-6 max-w-5xl mx-auto">
              <div className="space-y-1">
                <h2 className="text-2xl font-semibold tracking-tight text-slate-100">
                  How to use
                </h2>
                <p className="text-sm text-slate-500 max-w-2xl">
                  Welcome to HomeBank Bridge. This tool is designed to bridge
                  the gap between your daily logging and the powerful HomeBank
                  analysis suite. Now featuring a fully responsive mobile-first
                  design.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-6">
                  <div className="w-10 h-10 bg-indigo-600/10 rounded-lg flex items-center justify-center text-indigo-400">
                    <svg
                      className="w-6 h-6"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2.5"
                        d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z"
                      />
                    </svg>
                  </div>
                  <h3 className="text-[15px] font-semibold text-slate-100">
                    Smart Logging & Mobile
                  </h3>
                  <p className="text-slate-400 text-sm leading-relaxed">
                    The{" "}
                    <span className="text-indigo-400 font-bold">Entries</span>{" "}
                    tab is your main hub, now fully optimized for mobile devices
                    with <span className="text-slate-100 font-bold">Card View</span>{" "}
                    and a bottom navigation bar.
                    <br />
                    <br />
                    <span className="text-slate-100 font-bold block mb-1">
                      Smart Autofill:
                    </span>{" "}
                    When you type a payee, the system predicts the category,
                    account, and payment mode based on your history.
                    <br />
                    <br />
                    <span className="text-slate-100 font-bold block mb-1">
                      Atomic Transfers:
                    </span>{" "}
                    Transfers automatically create two linked records
                    (Debit/Credit) that stay synchronized as one logical
                    operation.
                  </p>
                </div>

                <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-6">
                  <div className="w-10 h-10 bg-emerald-600/10 rounded-lg flex items-center justify-center text-emerald-400">
                    <svg
                      className="w-6 h-6"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2.5"
                        d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                      />
                    </svg>
                  </div>
                  <h3 className="text-[15px] font-semibold text-slate-100">
                    Export & Archives
                  </h3>
                  <p className="text-slate-400 text-sm leading-relaxed">
                    Generate{" "}
                    <span className="text-emerald-400 font-bold">
                      HomeBank-compliant CSVs
                    </span>{" "}
                    perfectly formatted with custom date formats and separators
                    defined in Options.
                    <br />
                    <br />
                    <span className="text-slate-100 font-bold block mb-1">
                      Export Logs:
                    </span>{" "}
                    Every export is archived in the{" "}
                    <span className="text-emerald-400 font-bold">
                      Export Logs
                    </span>{" "}
                    tab. You can view past manifests or re-download them anytime
                    without re-generating data. The system automatically groups
                    multi-account exports into structured zipped bundles.
                  </p>
                </div>

                <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-6">
                  <div className="w-10 h-10 bg-amber-600/10 rounded-lg flex items-center justify-center text-amber-400">
                    <svg
                      className="w-6 h-6"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2.5"
                        d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4m0 5c0 2.21-3.582 4-8 4s-8-1.79-8-4"
                      />
                    </svg>
                  </div>
                  <h3 className="text-[15px] font-semibold text-slate-100">
                    Vault & Advanced Import
                  </h3>
                  <p className="text-slate-400 text-sm leading-relaxed">
                    Manage multi-currency{" "}
                    <span className="text-amber-400 font-bold">Accounts</span>{" "}
                    and hierarchical Taxonomy. Real-time liquidity calculation
                    keeps you informed.
                    <br />
                    <br />
                    <span className="text-slate-100 font-bold block mb-1">
                      Smart CSV Import:
                    </span>{" "}
                    The Import Wizard features intelligent duplicate detection
                    (Date + Payee + Amount) and advanced header filtering. It
                    handles multiple date formats and automatically skips
                    existing records to prevent data pollution.
                  </p>
                </div>

                <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-6">
                  <div className="w-10 h-10 bg-rose-600/10 rounded-lg flex items-center justify-center text-rose-400">
                    <svg
                      className="w-6 h-6"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2.5"
                        d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                      />
                    </svg>
                  </div>
                  <h3 className="text-[15px] font-semibold text-slate-100">
                    Security & System
                  </h3>
                  <p className="text-slate-400 text-sm leading-relaxed">
                    Secured by a{" "}
                    <span className="text-rose-400 font-bold">
                      Single-Admin
                    </span>{" "}
                    system with encrypted sessions. Use the{" "}
                    <span className="text-slate-100 font-bold">Anonymize</span>{" "}
                    toggle in the sidebar to hide sensitive numbers in public.
                    <br />
                    <br />
                    <span className="text-slate-100 font-bold block mb-1">
                      System Options:
                    </span>{" "}
                    Access the Options tab to perform full database backups,
                    factory resets, or manage User Registration settings. The
                    system is container-ready for secure self-hosted deployment.
                  </p>
                </div>
              </div>

              {/* Mobile-only Links (Desktop has sidebar) */}
              <div className="md:hidden space-y-4 pt-4 border-t border-slate-800/50">
                <a
                  href="https://github.com/MarynarzSwiata/HomeBank-Bridge"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-3 p-3 bg-slate-900 border border-slate-800 rounded-xl text-sm font-medium text-slate-400 hover:text-indigo-400 hover:bg-slate-800 transition-all active:scale-95 group"
                >
                  <svg
                    className="w-4 h-4"
                    fill="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
                  </svg>
                  GitHub Project
                </a>
                <button
                  onClick={() => setIsDonateModalOpen(true)}
                  className="w-full flex items-center justify-center gap-3 p-3 bg-slate-900 border border-slate-800 rounded-xl text-sm font-medium text-slate-400 hover:text-indigo-400 hover:bg-slate-800 transition-all active:scale-95 group"
                >
                  <svg
                    className="w-4 h-4 text-indigo-400"
                    fill="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path d="M7.076 21.337H2.47a.641.641 0 0 1-.633-.74L4.944.901C5.016.393 5.464 0 5.972 0h10.362c3.567 0 5.166 1.765 4.88 4.417-.168 1.551-.838 3.13-1.927 4.544-1.22 1.587-2.863 2.628-4.75 3.023l-.116.024c-.754.148-1.206.561-1.34 1.23l-1.35 6.757c-.085.424-.455.742-.887.742h-3.955l.82-4.102c.022-.112.12-.193.234-.193h2.32c.321 0 .58-.26.58-.582a.582.582 0 0 0-.012-.117l-.582-2.91a.583.583 0 0 0-.57-.468h-2.32c-.322 0-.58.26-.58.582a.58.58 0 0 0 .012.117l-.82 4.1z" />
                  </svg>
                  Donate via PayPal
                </button>
              </div>

              <div className="bg-indigo-600/10 p-12 rounded-[4rem] border-2 border-indigo-500/20 text-center space-y-6">
                <p className="text-indigo-400 font-black uppercase tracking-widest text-xs">
                  Ready to start?
                </p>
                <button
                  onClick={() => setActiveTab("transactions")}
                  className="px-10 min-h-[44px] py-2.5 bg-indigo-600 text-white rounded-xl font-semibold text-sm shadow-2xl shadow-indigo-600/40 hover:scale-105 transition-all active:scale-95"
                >
                  Go to Manifest
                </button>
              </div>
            </div>
          )}

          {/* Stays mounted, so an unfinished review survives a visit to another tab */}
          <div hidden={activeTab !== "statements"}>
            <StatementImport
              key={reviewKey}
              active={activeTab === "statements"}
              accounts={accountsHook.accounts}
              categories={categoriesHook.categories}
              onSaved={async () => { await refreshAll().catch(() => {}); }}
              notify={(msg, type) => showToast(msg, type)}
            />
          </div>

          {activeTab === "transactions" && (
            <div className="animate-in fade-in slide-in-from-bottom-8 duration-500">
              {isBootstrapping ? (
                <div className="flex flex-col items-center justify-center py-20 space-y-4">
                  <div className="w-12 h-12 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin" />
                  <p className="text-slate-400 text-sm font-bold">
                    Loading Transactions...
                  </p>
                </div>
              ) : bootstrapError &&
                transactionsHook.transactions.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 space-y-4">
                  <div className="w-16 h-16 bg-red-500/20 rounded-full flex items-center justify-center">
                    <svg
                      className="w-8 h-8 text-red-500"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2"
                        d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                      />
                    </svg>
                  </div>
                  <p className="text-red-400 text-sm font-bold text-center max-w-md">
                    {bootstrapError}
                  </p>
                  <button
                    onClick={refreshAll}
                    className="px-6 py-3 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-500 transition-all shadow-lg hover:text-white"
                  >
                    Retry Connection
                  </button>
                </div>
              ) : (
                <div className="relative z-20 max-w-7xl mx-auto pb-20 px-6">
                  <TransactionsView
                    openNewEntry={pendingNewEntry}
                    onNewEntryOpened={clearPendingNewEntry}
                    transactions={transactionsHook.transactions}
                    accounts={accountsHook.accounts} // Using hook data for accurate latest state
                    categories={categoriesHook.categories}
                    payees={payeesHook.payees}
                    isLoading={transactionsHook.isLoading}
                    isSaving={transactionsHook.isSaving}
                    error={transactionsHook.error || bootstrapError}
                    dateFormat={dateFormat}
                    decimalSeparator={decimalSeparator}
                    isAnonymized={isAnonymized}
                    initialAccountFilter={transactionsAccountFilter}
                    onClearAccountFilter={() =>
                      setTransactionsAccountFilter("")
                    }
                    onSaveTransaction={handleSaveTransaction}
                    onDeleteTransaction={handleDeleteTransaction}
                    onRefresh={handleRefreshTransactions}
                    onClearError={() => {}} // Error cleared automatically on actions
                    onToggleAnonymize={toggleAnonymize}
                    onCategoryCreate={async (name, parentId) => {
                      return handleCreateCategory({
                        name,
                        type: "-",
                        parentId,
                      });
                    }}
                    onExportLogged={handleRefreshTransactions}
                    onSetStatus={handleSetTransactionStatus}
                    rules={rules}
                    templates={scheduled.items}
                  />

                  {/* Import Button (Temporary location until ImportView is refactored) */}
                </div>
              )}
            </div>
          )}

          {activeTab === "accounts" && (
            <AccountsView
              accounts={accountsHook.accounts}
              rates={rates}
              createAccount={handleCreateAccount}
              updateAccount={handleUpdateAccount}
              deleteAccount={handleDeleteAccount}
              isSaving={accountsHook.isSaving}
              error={accountsHook.error}
              isAnonymized={isAnonymized}
              viewAccountHistory={viewAccountHistory}
              currencies={availableCurrencies}
              dateFormat={dateFormat}
              decimalSeparator={decimalSeparator}
              onExportLogged={handleRefreshTransactions}
              onToggleAnonymize={toggleAnonymize}
            />
          )}

          {activeTab === "categories" && (
            <CategoriesView
              categories={categoriesHook.categories}
              createCategory={handleCreateCategory}
              updateCategory={handleUpdateCategory}
              deleteCategory={handleDeleteCategory}
              isSaving={categoriesHook.isSaving}
              error={categoriesHook.error}
              refresh={categoriesHook.refresh}
              onExportLogged={handleRefreshTransactions}
            />
          )}

          {activeTab === "payees" && (
            <PayeesView
              payees={payeesHook.payees}
              categories={categoriesHook.categories}
              createPayee={handleCreatePayee}
              updatePayee={handleUpdatePayee}
              deletePayee={handleDeletePayee}
              isSaving={payeesHook.isSaving}
              error={payeesHook.error}
              onRefresh={handleRefreshTransactions}
              isAnonymized={isAnonymized}
              onToggleAnonymize={toggleAnonymize}
              onExportLogged={handleRefreshTransactions}
            />
          )}

          {/* ... Rest of the file content (export_log, options) ... */}
          {activeTab === "export_log" && (
            <ExportHistoryView exportLogHook={exportLogHook} dateFormat={dateFormat} decimalSeparator={decimalSeparator} />
          )}

          {activeTab === "options" && (
            <div className="animate-in fade-in slide-in-from-bottom-8 duration-700 space-y-6 max-w-5xl mx-auto">
              <div className="space-y-1">
                <h2 className="text-2xl font-semibold tracking-tight text-slate-100">
                  Settings
                </h2>
                <p className="text-sm text-slate-500">
                  Backups, HomeBank file, exchange rates and preferences.
                </p>
                <div className="flex items-center gap-3 pt-3">
                  <span className="text-sm text-slate-500">Theme</span>
                  <ThemeSwitch className="w-56" />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Data Backup & Snapshots */}
                <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-8 flex flex-col justify-between">
                  <div className="space-y-6">
                    <div className="w-10 h-10 bg-indigo-600/10 rounded-lg flex items-center justify-center text-indigo-400">
                      <svg
                        className="w-6 h-6"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="2.5"
                          d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4m0 5c0 2.21-3.582 4-8 4s-8-1.79-8-4"
                        />
                      </svg>
                    </div>
                    <h3 className="text-[15px] font-semibold text-slate-100">
                      Database Management
                    </h3>
                    <p className="text-slate-400 text-sm leading-relaxed">
                      Download a complete replica of your application database
                      or restore from a previously saved snapshot. Snapshots are
                      named{" "}
                      <span className="text-indigo-400 font-bold">
                        database-data
                      </span>
                      .
                    </p>
                  </div>
                  <div className="flex flex-col gap-3">
                    <button
                      onClick={handleBackup}
                      className="w-full min-h-[44px] py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold text-sm shadow-2xl shadow-indigo-600/20 transition-all active:scale-95 flex items-center justify-center gap-3 hover:text-white"
                    >
                      <svg
                        className="w-5 h-5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="2.5"
                          d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                        />
                      </svg>
                      Download data.db
                    </button>
                    <button
                      onClick={() => setIsRestoreModalOpen(true)}
                      className="w-full min-h-[44px] py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-semibold text-sm transition-all active:scale-95 flex items-center justify-center gap-3"
                    >
                      <svg
                        className="w-5 h-5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="2.5"
                          d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-8l-4-4m0 0L8 8m4-4v12"
                        />
                      </svg>
                      Restore snapshot
                    </button>
                  </div>
                </div>

                <AutoBackups
                  onRestored={async () => {
                    dropStatementReview();
                    await Promise.all([refreshAll(), refreshScheduled(), refreshRules(), refreshRates()]).catch(() => {});
                  }}
                  notify={(msg, type) => showToast(msg, type)}
                />

                <HomeBankImport
                  onBackup={handleBackup}
                  onImported={async () => {
                    dropStatementReview();
                    await Promise.all([refreshAll(), refreshScheduled(), refreshRules(), refreshRates()]).catch(() => {});
                  }}
                  notify={(msg, type) => showToast(msg, type)}
                />

                <CurrencyRatesEditor
                  rates={rates}
                  currencies={availableCurrencies}
                  onSave={saveRates}
                />

                {/* Localization Settings */}
                <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-8 flex flex-col justify-between">
                  <div className="space-y-6">
                    <div className="w-10 h-10 bg-indigo-600/10 rounded-lg flex items-center justify-center text-indigo-400">
                      <svg
                        className="w-6 h-6"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="2.5"
                          d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                        />
                      </svg>
                    </div>
                    <h3 className="text-[15px] font-semibold text-slate-100">
                      Localization & Formats
                    </h3>
                    <p className="text-slate-400 text-sm leading-relaxed">
                      Customize output formats for compatibility with your
                      regional settings or specific HomeBank import
                      requirements.
                    </p>

                    <div className="space-y-6">
                      <SearchableSelect
                        label="CSV Date Format"
                        placeholder="Select Date Format"
                        value={dateFormat}
                        onChange={updateDateFormat}
                        options={DATE_FORMATS.map((fmt) => ({
                          id: fmt.id,
                          name: fmt.name,
                        }))}
                        searchable={false}
                      />
                      <p className="text-[8px] text-slate-600 font-bold italic px-2 -mt-4">
                        Example Output: {formatDateForExport(getTodayISO())}
                      </p>

                      <SearchableSelect
                        label="CSV Decimal Separator"
                        placeholder="Select Separator"
                        value={decimalSeparator}
                        onChange={setDecimalSeparator}
                        options={[
                          { id: ",", name: 'Comma: "," (default)' },
                          { id: ".", name: 'Dot: "."' },
                        ]}
                        searchable={false}
                      />
                      <p className="text-[8px] text-slate-600 font-bold italic px-2 -mt-4">
                        Example Amount:{" "}
                        {(1234.56).toFixed(2).replace(".", decimalSeparator)}
                      </p>

                      <div className="flex justify-between items-center py-4 px-5 bg-slate-800/50 rounded-2xl border border-slate-700/50">
                        <div className="space-y-1">
                          <span className="text-xs font-black text-slate-100 uppercase">
                            Privacy Mode (Anonymize)
                          </span>
                          <p className="text-[10px] text-slate-500 font-medium">
                            {isAnonymized
                              ? "Hide sensitive financial values"
                              : "Show all financial values"}
                          </p>
                        </div>
                        <button
                          onClick={toggleAnonymize}
                          disabled={isLoadingSettings}
                          className={`relative w-14 h-8 rounded-full transition-all duration-300 ${
                            isAnonymized ? "bg-indigo-600" : "bg-slate-700"
                          }`}
                        >
                          <span
                            className={`absolute top-1 w-6 h-6 bg-white rounded-full shadow-lg transition-all duration-300 ${
                              isAnonymized ? "left-7" : "left-1"
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Currency Management */}
                <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-8 flex flex-col justify-between">
                  <div className="space-y-6">
                    <div className="w-10 h-10 bg-indigo-600/10 rounded-lg flex items-center justify-center text-indigo-400">
                      <svg
                        className="w-6 h-6"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="2.5"
                          d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                        />
                      </svg>
                    </div>
                    <h3 className="text-[15px] font-semibold text-slate-100">
                      Currency Lexicon
                    </h3>
                    <p className="text-slate-400 text-sm leading-relaxed">
                      Manage available currency codes. Renaming an active code
                      will update all associated accounts globally.
                    </p>

                    <div className="max-h-48 overflow-y-auto no-scrollbar">
                      <table className="w-full">
                        <thead>
                          <tr className="text-[9px] font-black uppercase text-slate-500 border-b border-slate-800">
                            <th className="text-left py-2 px-2">Code</th>
                            <th className="text-left py-2 px-2">Accounts</th>
                            <th className="text-right py-2 px-2">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {availableCurrencies.length === 0 ? (
                            <tr>
                              <td colSpan={3} className="py-8 text-center">
                                <p className="text-slate-500 text-sm">
                                  No currencies yet.
                                </p>
                                <p className="text-slate-600 text-xs mt-1">
                                  Create an account to add currencies.
                                </p>
                              </td>
                            </tr>
                          ) : (
                            availableCurrencies.map((cur) => {
                              const accountCount = accountsHook.accounts.filter(
                                (a) => a.currency === cur
                              ).length;
                              const isEditing = editingCurrency === cur;

                              return (
                                <tr
                                  key={cur}
                                  className="border-b border-slate-800/50 hover:bg-slate-800/30"
                                >
                                  <td className="py-2 px-2">
                                    {isEditing ? (
                                      <input
                                        autoFocus
                                        value={editCurrencyValue}
                                        onChange={(e) =>
                                          setEditCurrencyValue(
                                            e.target.value.toUpperCase()
                                          )
                                        }
                                        onBlur={() =>
                                          applyCurrencyRename(
                                            cur,
                                            editCurrencyValue
                                          )
                                        }
                                        onKeyDown={(e) =>
                                          e.key === "Enter" &&
                                          applyCurrencyRename(
                                            cur,
                                            editCurrencyValue
                                          )
                                        }
                                        className="px-2 py-1 bg-indigo-600 text-white rounded text-[10px] font-black uppercase outline-none w-16"
                                      />
                                    ) : (
                                      <span className="text-[11px] font-black text-slate-100 uppercase">
                                        {cur}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 px-2">
                                    <span className="text-[9px] font-bold text-emerald-500 uppercase">
                                      {accountCount}{" "}
                                      {accountCount === 1
                                        ? "account"
                                        : "accounts"}
                                    </span>
                                  </td>
                                  <td className="py-2 px-2 text-right">
                                    {!isEditing && (
                                      <button
                                        onClick={() => startRenameCurrency(cur)}
                                        className="text-[9px] font-bold text-indigo-400 hover:text-indigo-300 uppercase"
                                      >
                                        Rename
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* System Diagnostics */}
                <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-8">
                  <div className="w-10 h-10 bg-emerald-600/10 rounded-lg flex items-center justify-center text-emerald-400">
                    <svg
                      className="w-6 h-6"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2.5"
                        d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
                      />
                    </svg>
                  </div>
                  <h3 className="text-[15px] font-semibold text-slate-100">
                    Environment Stats
                  </h3>
                  <div className="space-y-4">
                    <div className="flex justify-between items-center py-3 border-b border-slate-800">
                      <span className="text-[10px] font-black text-slate-500 uppercase">
                        Engine
                      </span>
                      <span className="text-[10px] font-black text-slate-100 uppercase">
                        REST API + SQLite
                      </span>
                    </div>
                    <div className="flex justify-between items-center py-3 border-b border-slate-800">
                      <span className="text-[10px] font-black text-slate-500 uppercase">
                        Records
                      </span>
                      <span className="text-[10px] font-black text-slate-100 uppercase">
                        {transactionsHook.transactions.length} Transactions
                      </span>
                    </div>
                    <div className="flex justify-between items-center py-3 border-b border-slate-800">
                      <span className="text-[10px] font-black text-slate-500 uppercase">
                        Last Export
                      </span>
                      <span className="text-[10px] font-black text-slate-100 uppercase">
                        {exportLogHook.exportLogs[0]?.timestamp
                          ? new Date(
                              exportLogHook.exportLogs[0].timestamp
                            ).toLocaleDateString()
                          : "Never"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Export Management Removed (Distributed to Views) */}

                {/* User Management (Admin only) */}
                {auth.user?.isAdmin && (
                  <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-8">
                    <div className="space-y-6">
                      <div className="w-10 h-10 bg-purple-600/10 rounded-lg flex items-center justify-center text-purple-400">
                        <svg
                          className="w-6 h-6"
                          fill="none"
                          stroke="currentColor"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth="2.5"
                            d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197m13.5-9a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0z"
                          />
                        </svg>
                      </div>
                      <h3 className="text-[15px] font-semibold text-slate-100">
                        User Management
                      </h3>
                      <p className="text-slate-400 text-sm leading-relaxed">
                        Control user registration settings. When enabled, new
                        users can create accounts via the login screen.
                      </p>
                    </div>
                    <div className="space-y-4">
                      <div className="flex justify-between items-center py-4 px-5 bg-slate-800/50 rounded-2xl border border-slate-700">
                        <div className="space-y-1">
                          <span className="text-xs font-black text-slate-100 uppercase">
                            Allow Registration
                          </span>
                          <p className="text-[10px] text-slate-500 font-medium">
                            {appSettings.allow_registration === "true"
                              ? "New users can create accounts"
                              : "Registration is disabled"}
                          </p>
                        </div>
                        <button
                          onClick={toggleRegistration}
                          disabled={isLoadingSettings}
                          className={`relative w-14 h-8 rounded-full transition-all duration-300 ${
                            appSettings.allow_registration === "true"
                              ? "bg-purple-600"
                              : "bg-slate-700"
                          }`}
                        >
                          <span
                            className={`absolute top-1 w-6 h-6 bg-white rounded-full shadow-lg transition-all duration-300 ${
                              appSettings.allow_registration === "true"
                                ? "left-7"
                                : "left-1"
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Reset System */}
                <div className="bg-rose-950/10 p-10 rounded-[3rem] border border-rose-500/20 space-y-8">
                  <div className="w-10 h-10 bg-rose-600/10 rounded-lg flex items-center justify-center text-rose-500">
                    <svg
                      className="w-6 h-6"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2.5"
                        d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                      />
                    </svg>
                  </div>
                  <h3 className="text-[15px] font-semibold text-rose-500">
                    Danger Zone
                  </h3>
                  <p className="text-slate-400 text-sm leading-relaxed">
                    This instance is connected to a persistent SQLite backend.
                    All changes are synchronized in real-time. This action will
                    permanently delete all your records.
                  </p>
                  <button
                    onClick={() => setIsResetModalOpen(true)}
                    className="w-full min-h-[44px] py-2.5 bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white rounded-xl font-semibold text-sm transition-all active:scale-95"
                  >
                    Hard Reset Environment
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        {activeTab !== "statements" && <button
          type="button"
          onClick={startNewEntry}
          aria-label="New transaction"
          className="md:hidden fixed right-4 bottom-[104px] z-[110] w-14 h-14 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white shadow-2xl flex items-center justify-center active:scale-95 transition-transform"
        >
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.4" d="M12 5v14M5 12h14" />
          </svg>
        </button>}

        <nav className="md:hidden flex justify-between gap-1 overflow-x-auto no-scrollbar px-2 py-4 bg-slate-900 backdrop-blur-3xl border-t border-slate-800 fixed bottom-0 left-0 right-0 z-[100]">
          <NavItem id="home" icon="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" label="Home" />
          <NavItem id="transactions" icon="M12 4v16m8-8H4" label="Entries" />
          <NavItem id="statements" icon="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-8l-4-4m0 0L8 8m4-4v12" label="Import" />
          <NavItem
            id="accounts"
            icon="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"
            label="Accounts"
          />
          <NavItem id="scheduled" icon="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" label="Templates" />
          <NavItem id="rules" icon="M13 10V3L4 14h7v7l9-11h-7z" label="Rules" />
          <NavItem id="budget" icon="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" label="Budget" />
          <NavItem id="reports" icon="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" label="Reports" />
          <NavItem
            id="categories"
            icon="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"
            label="Categories"
          />
          <NavItem
            id="payees"
            icon="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2m16-10a4 4 0 11-8 0 4 4 0 018 0z"
            label="Payees"
          />
          <NavItem id="export_log" icon="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" label="Exports" />
          <NavItem
            id="options"
            icon="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
            label="Settings"
          />
        </nav>

        {/* Modals removed (Import/Delete/Export handlers moved to Views) */}

        {/* --- System Modals --- */}

        {/* Reset Confirmation Modal */}
        {isResetModalOpen && (
          <div className="fixed inset-0 z-[1000] flex items-center justify-center p-6 bg-black/40 backdrop-blur-sm animate-in fade-in duration-300">
            <div className="bg-slate-900 border-2 border-rose-500/30 rounded-[3rem] p-10 max-w-lg w-full shadow-2xl space-y-8">
              <div className="w-16 h-16 bg-rose-500/10 rounded-2xl flex items-center justify-center text-rose-500 mx-auto">
                <svg
                  className="w-8 h-8"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2.5"
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                  />
                </svg>
              </div>
              <div className="text-center space-y-2">
                <h3 className="text-lg font-semibold text-slate-100">
                  Hard Reset?
                </h3>
                <p className="text-slate-400 text-sm">
                  This action is irreversible! All transactions, accounts, and
                  categories will be permanently deleted from the backend
                  database.
                </p>
                <p className="text-slate-400 text-sm">
                  The statement import memory is cleared too. Afterwards import
                  the HomeBank .xhb file first, then bank statements.
                </p>
              </div>
              <div className="flex flex-col gap-3">
                <button
                  onClick={() => handleReset(true)}
                  className="w-full min-h-[44px] py-2.5 bg-indigo-600 text-white rounded-xl font-semibold text-sm shadow-xl shadow-indigo-600/20 active:scale-95 transition-all"
                >
                  Backup & Reset (Recommended)
                </button>
                <button
                  onClick={() => handleReset(false)}
                  className="w-full min-h-[44px] py-2.5 bg-rose-600 text-white rounded-xl font-semibold text-sm shadow-xl shadow-rose-600/20 active:scale-95 transition-all"
                >
                  Confirm Full Wipe
                </button>
                <button
                  onClick={() => setIsResetModalOpen(false)}
                  className="w-full min-h-[44px] py-2.5 bg-slate-800 text-slate-300 rounded-xl font-semibold text-sm active:scale-95 transition-all"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Restore Confirmation Modal */}
        {isRestoreModalOpen && (
          <div className="fixed inset-0 z-[1000] flex items-center justify-center p-6 bg-black/40 backdrop-blur-sm animate-in fade-in duration-300">
            <div className="bg-slate-900 border-2 border-indigo-500/30 rounded-[3rem] p-10 max-w-lg w-full shadow-2xl space-y-8">
              <div className="w-16 h-16 bg-indigo-500/10 rounded-2xl flex items-center justify-center text-indigo-400 mx-auto">
                <svg
                  className="w-8 h-8"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2.5"
                    d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-8l-4-4m0 0L8 8m4-4v12"
                  />
                </svg>
              </div>
              <div className="text-center space-y-2">
                <h3 className="text-lg font-semibold text-slate-100">
                  Restore System?
                </h3>
                <p className="text-slate-400 text-sm">
                  Uploading a database file will completely replace your current
                  system state. Make sure you have a backup of your current
                  work.
                </p>
              </div>
              <div className="space-y-4">
                <div className="relative group">
                  <input
                    type="file"
                    accept=".db"
                    onChange={(e) =>
                      setRestoreFile(e.target.files?.[0] || null)
                    }
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                  />
                  <div className="bg-slate-950/50 border-2 border-dashed border-slate-700 group-hover:border-indigo-500 transition-colors p-6 rounded-2xl text-center">
                    <p className="text-[13px] font-medium text-slate-500">
                      {restoreFile
                        ? restoreFile.name
                        : "Choose .db file to restore"}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col gap-3">
                  <button
                    disabled={!restoreFile || isSaving}
                    onClick={handleRestore}
                    className={`w-full min-h-[44px] py-2.5 rounded-xl font-semibold text-sm transition-all active:scale-95 ${
                      !restoreFile || isSaving
                        ? "bg-slate-800 text-slate-600 grayscale cursor-not-allowed"
                        : "bg-indigo-600 text-white shadow-xl shadow-indigo-600/20"
                    }`}
                  >
                    {isSaving ? "Restoring..." : "Restore Now"}
                  </button>
                  <button
                    onClick={() => {
                      setIsRestoreModalOpen(false);
                      setRestoreFile(null);
                    }}
                    className="w-full min-h-[44px] py-2.5 bg-slate-800 text-slate-300 rounded-xl font-semibold text-sm active:scale-95 transition-all"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
        {/* Donate Modal */}
        {isDonateModalOpen && (
          <div
            className="fixed inset-0 z-[2000] flex items-center justify-center p-6 bg-black/40 backdrop-blur-sm animate-in fade-in duration-300"
            onClick={() => setIsDonateModalOpen(false)}
          >
            <div
              className="bg-slate-900 border-2 border-indigo-500/30 rounded-[3rem] p-10 max-w-md w-full shadow-2xl space-y-8 relative"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => setIsDonateModalOpen(false)}
                className="absolute top-6 right-6 p-2 bg-slate-800 rounded-full hover:bg-slate-700 transition-colors text-slate-400 hover:text-slate-100"
              >
                <svg
                  className="w-5 h-5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>

              <div className="text-center space-y-4">
                <div className="w-16 h-16 bg-indigo-600/10 rounded-2xl flex items-center justify-center text-indigo-400 mx-auto">
                  <svg
                    className="w-8 h-8"
                    fill="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path d="M7.076 21.337H2.47a.641.641 0 0 1-.633-.74L4.944.901C5.016.393 5.464 0 5.972 0h10.362c3.567 0 5.166 1.765 4.88 4.417-.168 1.551-.838 3.13-1.927 4.544-1.22 1.587-2.863 2.628-4.75 3.023l-.116.024c-.754.148-1.206.561-1.34 1.23l-1.35 6.757c-.085.424-.455.742-.887.742h-3.955l.82-4.102c.022-.112.12-.193.234-.193h2.32c.321 0 .58-.26.58-.582a.582.582 0 0 0-.012-.117l-.582-2.91a.583.583 0 0 0-.57-.468h-2.32c-.322 0-.58.26-.58.582a.58.58 0 0 0 .012.117l-.82 4.1z" />
                  </svg>
                </div>
                <h3 className="text-lg font-semibold text-slate-100">
                  Support the Bridge
                </h3>
                <p className="text-slate-400 text-sm">
                  Scan the QR code below to donate via PayPal. Your support
                  helps keep the bridge strong!
                </p>
              </div>

              <div className="bg-white p-4 rounded-3xl mx-auto w-fit shadow-inner">
                <img
                  src="/donate-qr.png"
                  alt="Donate QR Code"
                  className="w-48 h-48 object-contain"
                />
              </div>

              <div className="text-center space-y-1">
                <a
                  href="https://paypal.me/newbes"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-indigo-400 text-xs font-bold hover:text-slate-100 transition-colors uppercase tracking-widest"
                >
                  paypal.me/newbes
                </a>
                <p className="text-[10px] font-bold text-slate-600 uppercase tracking-widest">
                  Thank You!
                </p>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Toast Notification System */}
      <div ref={toastsRef} popover="manual" role="status" className="m-0 bg-transparent overflow-visible top-auto right-auto fixed bottom-28 md:bottom-10 md:right-10 left-1/2 -translate-x-1/2 md:left-auto md:translate-x-0 z-[2000] flex-col [&:popover-open]:flex gap-3 px-6 md:px-0 max-w-[90vw] md:max-w-md w-full pointer-events-none">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`p-4 md:p-6 rounded-2xl md:rounded-[2rem] shadow-2xl border backdrop-blur-3xl animate-toast-in flex items-center gap-4 md:gap-5 pointer-events-auto ${
              toast.type === "success"
                ? "bg-emerald-950/40 border-emerald-500/30 text-emerald-400"
                : toast.type === "error"
                ? "bg-rose-950/40 border-rose-500/30 text-rose-400"
                : "bg-indigo-950/40 border-indigo-500/30 text-indigo-400"
            }`}
          >
            <div
              className={`w-8 h-8 md:w-10 md:h-10 rounded-xl md:rounded-2xl flex items-center justify-center shrink-0 ${
                toast.type === "success"
                  ? "bg-emerald-500/10"
                  : toast.type === "error"
                  ? "bg-rose-500/10"
                  : "bg-indigo-500/10"
              }`}
            >
              {toast.type === "success" ? (
                <svg
                  className="w-4 h-4 md:w-5 md:h-5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="3"
                    d="M5 13l4 4L19 7"
                  />
                </svg>
              ) : toast.type === "error" ? (
                <svg
                  className="w-4 h-4 md:w-5 md:h-5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="3"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              ) : (
                <svg
                  className="w-4 h-4 md:w-5 md:h-5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="3"
                    d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              )}
            </div>
            <p className="text-[10px] md:text-[11px] font-black uppercase tracking-[0.1em] leading-relaxed">
              {toast.message}
            </p>
          </div>
        ))}
      </div>

      <style>{`
        @keyframes fadeIn { from { opacity: 0; transform: translateY(40px); } to { opacity: 1; transform: translateY(0); } }
        .animate-in { animation: fadeIn 0.8s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
        @keyframes toastIn { from { opacity: 0; transform: translateX(50px) scale(0.95); } to { opacity: 1; transform: translateX(0) scale(1); } }
        .animate-toast-in { animation: toastIn 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
        @keyframes hbb-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.5; transform: scale(0.95); } }
        .animate-hbb-pulse-1 { animation: hbb-pulse 2s infinite ease-in-out; }
        .animate-hbb-pulse-2 { animation: hbb-pulse 2s infinite ease-in-out 0.3s; }
        .animate-hbb-pulse-3 { animation: hbb-pulse 2s infinite ease-in-out 0.6s; }
        @keyframes bridge-glow { 0%, 100% { opacity: 0.2; width: 4px; } 50% { opacity: 1; width: 12px; } }
        .animate-bridge-glow { animation: bridge-glow 3s infinite ease-in-out; }
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
        input, select { background-color: rgba(2, 6, 23, 0.8); }
        option { background-color: #0f172a; color: #fff; }
        .color-scheme-dark { color-scheme: dark; }
      `}</style>
    </div>
  );
};

export default App;
