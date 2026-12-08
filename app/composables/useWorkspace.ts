// Reactive workspace store: the MT5 connection session shared by every page,
// plus the shared UI surfaces (toast + the single open modal). A module-level
// singleton so every page/component/modal shares one source of truth.

import { reactive, ref, readonly } from "vue";
import {
  ApiClient,
  connectionBody,
  errorMessage,
  loginError,
  type ConnectionList,
  type ConnectionValues,
} from "~/utils/api";
import { sleep } from "~/utils/format";

export type RouteName =
  | "trade"
  | "desk"
  | "strategies"
  | "monitor"
  | "journal"
  | "connection";

export const ROUTE_PATHS: Record<RouteName, string> = {
  trade: "/trade",
  desk: "/v2",
  strategies: "/v2/strategies",
  monitor: "/v2/monitor",
  journal: "/v2/journal",
  connection: "/connection",
};

export interface ModalState {
  type: string;
  [key: string]: any;
}

interface WorkspaceState {
  route: RouteName;
  health: any;
  menu: boolean;
  mode: "disconnected" | "api";
  api: ApiClient | null;
  base: string;
  connection: any;
  connectionList: ConnectionList | null;
  connectMode: "demo" | "real";
  historyOnly: boolean;
  symbol: string;
  spec: any;
  account: any;
  networkError: string;
  now: number;
  brokerBackend: string;
}

// Placeholder until GET /mt5/status (or the connection row) reports the account.
const emptyAccount = () => ({
  login: null as number | null,
  server: "",
  mode: "",
  equity: NaN,
  currency: "USD",
  trade_allowed: false,
});

const state = reactive<WorkspaceState>({
  route: "desk",
  health: null,
  menu: false,
  mode: "disconnected",
  api: null,
  base: "",
  connection: null,
  connectionList: null,
  connectMode: "demo",
  historyOnly: false,
  symbol: "XAUUSD",
  spec: null,
  account: emptyAccount(),
  networkError: "",
  now: Date.now(),
  brokerBackend: "",
});

// Shared UI surfaces (toast + the single open modal) and transient busy/error.
const toastMessage = ref("");
const modal = ref<ModalState | null>(null);
const modalError = ref("");
const modalBusy = ref(false);

let toastTimer: ReturnType<typeof setTimeout> | undefined;

function toast(message: string) {
  toastMessage.value = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastMessage.value = ""), 4500);
}

// Back to the disconnected workspace: no connection, no server data.
function resetSession() {
  state.mode = "disconnected";
  state.api = null;
  state.base = "";
  state.connection = null;
  state.connectionList = null;
  state.historyOnly = false;
  state.health = null;
  state.symbol = "XAUUSD";
  state.spec = null;
  state.account = emptyAccount();
  state.brokerBackend = "";
  state.networkError = "";
}

// The server blocks new entries while a command has an uncertain broker outcome.
function exposureBlocked() {
  return !!state.health?.new_exposure_blocked;
}

// Why trading actions are unavailable right now.
function sessionBlocker(): string | null {
  if (!state.api) return "Connect your MT5 account first.";
  if (!state.connection || state.historyOnly)
    return "Trading is paused until the MT5 worker is logged into this account.";
  if (state.networkError)
    return "Restore the terminal connection before submitting a new entry.";
  if (!state.account.trade_allowed)
    return "The terminal or account has disabled trading.";
  return null;
}

// ---- Navigation ----------------------------------------------------------

function go(route: RouteName) {
  navigateTo(ROUTE_PATHS[route]);
}

// ---- Modal plumbing ------------------------------------------------------

function openModal(m: ModalState) {
  modalError.value = "";
  modalBusy.value = false;
  modal.value = m;
}

function closeModal() {
  modal.value = null;
  modalError.value = "";
  modalBusy.value = false;
}

// ---- Connection + sync ---------------------------------------------------

let refreshEpoch = 0;
let syncTick = 0;

// After a 202 the worker is still logging the terminal in. Poll GET
// /mt5/connections until this connection is `active` or reports a login error;
// null means it is still switching (or the list is unreadable) when the wait
// runs out; the background sync keeps checking after that.
async function awaitLogin(api: ApiClient, id: string, timeout = 30000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const list = await api.connections().catch(() => null);
    const row = list?.connections.find((c) => c.id === id);
    if (row?.active) return row;
    const failed = loginError(list, id);
    if (failed) throw new Error("MT5 login failed: " + failed);
    await sleep(1500);
  }
  return null;
}

// Keep the session's view of its connection in step with the worker: trading
// opens once the terminal is on this account and pauses if it switches away.
function applyLink(list: ConnectionList) {
  state.connectionList = list;
  const row = list.connections.find((c) => c.id === state.connection?.id);
  if (!row) return;
  state.connection = { ...state.connection, ...row };
  state.historyOnly = !row.active;
}

// Health and account every tick; the connection list every sixth tick (every
// tick while the terminal is still switching); the symbol spec every twelfth.
async function refreshData(quiet = false, full = false) {
  if (!state.api) {
    if (!quiet) toast("Connect your MT5 account to load data.");
    return;
  }
  const epoch = ++refreshEpoch;
  const api = state.api!;
  const tick = ++syncTick;
  const every = (n: number) => full || !quiet || tick % n === 0;
  try {
    const health = await api.workerHealth();
    if (epoch !== refreshEpoch || api !== state.api) return;
    state.health = health;
    state.brokerBackend = health.broker_backend;
    let linkError: unknown = null;
    if (health.fresh && (state.historyOnly || every(6))) {
      const list = await api.connections().catch((error) => {
        linkError = error;
        return null;
      });
      if (epoch !== refreshEpoch || api !== state.api) return;
      if (list) applyLink(list);
    }
    const live = health.fresh && !state.historyOnly;
    const [status, symbols] = await Promise.allSettled([
      live ? api.status() : null,
      // The specification is null until the worker publishes a fresh snapshot.
      live && (!state.spec || every(12)) ? api.symbols() : null,
    ]);
    if (epoch !== refreshEpoch || api !== state.api) return;
    let firstError: unknown = linkError;
    if (status.status === "rejected") firstError ??= status.reason;
    else if (status.value)
      state.account = { ...state.account, ...status.value.account };
    if (symbols.status === "rejected") firstError ??= symbols.reason;
    else if (symbols.value) {
      state.symbol = symbols.value.symbols?.[0] ?? state.symbol;
      state.spec = symbols.value.specification ?? state.spec;
    }
    const failedLogin = loginError(state.connectionList, state.connection?.id);
    if (firstError) {
      state.networkError = errorMessage(firstError);
    } else if (!health.fresh) {
      state.networkError =
        "The MT5 worker snapshot is stale. Check the Windows terminal and worker. History is still available.";
    } else if (failedLogin) {
      state.networkError = `MT5 login failed: ${failedLogin}. Reconnect with the correct credentials.`;
    } else {
      state.networkError = "";
    }
    if (!quiet)
      toast(firstError ? "Refresh finished with errors." : "Connection checked.");
  } catch (error) {
    if (epoch !== refreshEpoch || api !== state.api) return;
    state.networkError = errorMessage(error);
  }
}

// Adopt a connection as this page's session and load its data. `connection`
// carries the GET /mt5/connections row fields (login, server, mode, active).
async function startSession(api: ApiClient, health: any, connection: any) {
  const live = connection.active && health.fresh;
  const [status, symbols] = await Promise.all([
    live ? api.status().catch(() => null) : null,
    api.symbols().catch(() => null),
  ]);
  resetSession();
  state.api = api;
  state.mode = "api";
  state.base = api.base;
  state.connection = connection;
  state.connectMode = connection.mode === "real" ? "real" : "demo";
  state.historyOnly = !live;
  state.health = health;
  state.brokerBackend = health.broker_backend;
  state.account = {
    ...emptyAccount(),
    login: connection.login,
    server: connection.server,
    mode: connection.mode,
    ...status?.account,
  };
  state.symbol = symbols?.symbols?.[0] ?? "XAUUSD";
  state.spec = symbols?.specification ?? null;
  await refreshData(true, true);
  return live;
}

async function connectApi(values: ConnectionValues & { base: string }) {
  const { base, ...credentials } = values;
  modalError.value = "";
  try {
    if (!base) throw new Error("Enter your FastAPI base URL.");
    const api = new ApiClient(base);
    const body = connectionBody(credentials);
    modalBusy.value = true;
    await api.health();
    const health = await api.workerHealth();
    const { status: created, data } = await api.connect(body);

    const id =
      data?.id ??
      data?.connection_id ??
      (await api.connections().catch(() => null))?.connections.find(
        (c) =>
          Number(c.login) === body.connection_login &&
          c.server === body.server &&
          c.mode === body.connectionType,
      )?.id;
    if (!id) throw new Error("The API did not return a connection id.");
    api.connectionId = id;
    let connection: any = {
      login: body.connection_login,
      server: body.server,
      mode: body.connectionType,
      broker: body.broker,
      ...data,
      id,
      active: created === 201,
    };
    if (!connection.active && health.fresh) {
      const row = await awaitLogin(api, id);
      if (row) connection = { ...connection, ...row };
    }
    closeModal();
    const live = await startSession(api, health, connection);
    toast(
      live
        ? "MT5 account connected."
        : "Connected. Trading is paused until the worker reconnects.",
    );
  } catch (e) {
    modalBusy.value = false;
    modalError.value = errorMessage(e);
  }
}

// On load, reattach to the connection the worker is logged into (or switching
// to) so the page opens on server data. Reads are scoped by connection_id
// alone, so no password is needed. Any failure leaves the page disconnected.
async function restoreSession(base: string) {
  if (state.api || !base) return;
  try {
    const api = new ApiClient(base);
    const [health, list] = await Promise.all([
      api.workerHealth(),
      api.connections(),
    ]);
    const row =
      list.connections.find((c) => c.active) ??
      list.connections.find(
        (c) => c.id === list.terminal?.requested_connection_id,
      );
    if (!row || state.api) return;
    api.connectionId = row.id;
    await startSession(api, health, row);
    state.connectionList ??= list;
  } catch {
    // Stay disconnected; the connect dialog reports errors in context.
  }
}

// API origin: the configured one, else the local dev server when running on
// localhost.
export function defaultBase(configured: string): string {
  if (configured) return configured;
  if (typeof location === "undefined") return "";
  return ["localhost", "127.0.0.1"].includes(location.hostname)
    ? "http://localhost:8000"
    : "";
}

function disconnect() {
  resetSession();
  closeModal();
  toast("API session disconnected.");
}

// ---- Background sync lifecycle -------------------------------------------

// The next poll is scheduled only after the previous one settles, so a slow
// server never sees back-to-back refreshes. Errors back off up to a minute.
const POLL_MS = 5000;
const POLL_MAX_MS = 60000;

let pollTimer: ReturnType<typeof setTimeout> | undefined;
let clockTimer: ReturnType<typeof setInterval> | undefined;
let pollDelay = POLL_MS;
let listenersBound = false;

async function poll() {
  if (!listenersBound) return;
  if (!document.hidden && state.api) {
    await refreshData(true);
    pollDelay = state.networkError
      ? Math.min(pollDelay * 2, POLL_MAX_MS)
      : POLL_MS;
  }
  if (listenersBound) pollTimer = setTimeout(poll, pollDelay);
}

function onVisibility() {
  if (!document.hidden && state.api) refreshData(true);
}
function onOffline() {
  if (state.api) state.networkError = "Your device is offline";
}
function onOnline() {
  if (state.api) refreshData(true);
}

function startBackgroundSync() {
  if (listenersBound) return;
  listenersBound = true;
  pollDelay = POLL_MS;
  pollTimer = setTimeout(poll, pollDelay);
  clockTimer = setInterval(() => (state.now = Date.now()), 5000);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("offline", onOffline);
  window.addEventListener("online", onOnline);
}

function stopBackgroundSync() {
  if (!listenersBound) return;
  listenersBound = false;
  clearTimeout(pollTimer);
  clearInterval(clockTimer);
  document.removeEventListener("visibilitychange", onVisibility);
  window.removeEventListener("offline", onOffline);
  window.removeEventListener("online", onOnline);
}

// HMR re-evaluates this module with fresh flags; stop the old timers first or
// every hot reload stacks another polling loop.
if (import.meta.hot) import.meta.hot.dispose(stopBackgroundSync);

export function useWorkspace() {
  return {
    state,
    toastMessage: readonly(toastMessage),
    modal,
    modalError,
    modalBusy,
    // derived helpers
    exposureBlocked,
    sessionBlocker,
    // navigation
    go,
    // modal plumbing
    openModal,
    closeModal,
    toast,
    // lifecycle
    restoreSession,
    startBackgroundSync,
    stopBackgroundSync,
    // actions
    connectApi,
    disconnect,
    refreshData,
  };
}
