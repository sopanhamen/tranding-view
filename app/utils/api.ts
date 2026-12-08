// FastAPI client + execution helpers for the Gold Market & MT5 API v0.2.0:
// the /api/v1 MT5 connection routes and the /api/v2 deterministic strategy
// pipeline.
// Network transport goes through Nuxt $fetch (exposed as window.aurumFetch).

export const TIMEFRAMES = ["M5", "M10", "M15", "M30", "H1", "H4"];

// Command states that still change without operator action. Prefer the server's
export const ACTIVE_STATES = new Set([
  "QUEUED",
  "PREPARING",
  "SUBMITTING",
  "PLACED",
]);

export const isFinal = (c: any): boolean =>
  c?.final ?? !ACTIVE_STATES.has(c?.state);

export const REGIMES = ["TRENDING", "BREAKOUT", "RANGING", "HIGH_VOLATILITY", "UNCLEAR"];

// The consensus checks in the order the server applies them.
export const CONSENSUS_CHECKS: [string, string][] = [
  ["DATA_QUALITY", "Data quality"],
  ["REGIME_CLEAR", "Regime clear"],
  ["SETUP_PRESENT", "Setup present"],
  ["DIRECTION_AGREES", "Direction agrees"],
  ["NO_CONFLICT", "No conflict"],
];

// ---- Errors ----------------------------------------------------------------

export class ApiError extends Error {
  status: number;
  code: string;
  detail: any;

  constructor(
    status: number,
    code: string,
    message: string,
    detail: any = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

// Plain-language copy for the stable `detail.code` values. The server message
// stays the fallback so new codes still read sensibly.
const CODE_COPY: Record<string, string> = {
  CONNECTION_REQUIRED:
    "This session has no MT5 connection. Connect your account again.",
  SNAPSHOT_STALE:
    "The MT5 worker snapshot is stale. Check the Windows terminal and worker.",
  QUOTE_STALE: "No recent broker quote. The market may be closed.",
  ACCOUNT_MISMATCH:
    "The terminal is logged into a different account than this connection.",
  MODE_MISMATCH: "The selected account mode does not match the MT5 terminal.",
  EXPOSURE_BLOCKED:
    "An execution outcome is unresolved. New entries are blocked until it is reconciled.",
  RESERVATION_EXISTS:
    "This analysis is already used by an order or plan. Run a fresh analysis for another entry.",
  PLAN_EXISTS: "This analysis already has a plan.",
  ANALYSIS_EXPIRED: "This analysis has expired. Run a fresh analysis.",
  ANALYSIS_REASSESS_REQUIRED:
    "This analysis has passed its reassessment time. Run a fresh analysis.",
  DECISION_NOT_ACTIONABLE:
    "This analysis says wait. Use a conditional trade plan instead of an order.",
  NO_ENTRY_RULE:
    "This analysis has no conditional entry rule, so it cannot back a plan.",
  ENTRY_OUT_OF_ZONE: "The order price must sit inside the analysis entry zone.",
  IDEMPOTENCY_CONFLICT:
    "This request key was already used with different values. Reopen the review and try again.",
  PLAN_NOT_CANCELLABLE:
    "The plan already left monitoring. Inspect its command and position instead.",
  COMMAND_NOT_CANCELLABLE:
    "The worker already claimed this command. Inspect its outcome instead.",
  ORDER_NOT_ACTIVE: "This pending order is no longer active at the broker.",
  POSITION_NOT_OPEN: "This position is no longer open in the latest snapshot.",
  IMAGE_STALE: "A screenshot capture time is too old or in the future.",
  IMAGE_INVALID:
    "A screenshot could not be read. Use a clear PNG, JPEG or WebP between 200px and 20MP.",
  IMAGE_TOO_LARGE: "A screenshot is larger than the upload limit.",
  AI_FAILED:
    "The AI provider failed or returned an invalid analysis. No trade was created.",
  SYMBOL_UNSUPPORTED: "The server is configured for a different symbol.",
  CONNECTION_NOT_FOUND:
    "The server no longer knows this connection. Connect your account again.",
  SWITCH_BLOCKED:
    "Commands are still executing on the current account. Wait for them, or cancel queued ones, before switching.",
  MOCK_DEMO_ONLY: "The server's mock broker only simulates demo accounts.",
  AI_NOT_CONFIGURED:
    "No AI provider is ready for analysis. Set one under Connection → AI provider.",
  CREDENTIALS_KEY_MISSING:
    "The server has no CREDENTIALS_KEY, so it cannot store an AI key. Set it on the server first.",
  ANALYSIS_MISMATCH: "This analysis belongs to a different MT5 connection.",
  SIDE_MISMATCH: "The order side differs from the analysis' proposed side.",
  TP_INDEX_INVALID: "The selected take-profit target does not exist.",
  NOT_FOUND: "This record was not found for the current connection.",
  // Command `result.code` values reported by the worker.
  TRADING_DISABLED: "The terminal or account has trading disabled.",
  ORDER_ALREADY_FILLED:
    "The pending order filled before it could be cancelled. Close the new position instead.",
  CANCEL_REJECTED: "The broker rejected the cancellation.",
  REAL_TRADING_DISABLED:
    "Real-account trading is disabled on the server. Enable it there explicitly.",
  // v2
  STRATEGY_NOT_FOUND: "The server does not know this strategy.",
  NOT_A_CANDIDATE:
    "This analysis was not created by the v2 consensus. Run consensus again.",
  NO_SETUP: "This candidate says wait. There is nothing to execute.",
  REWARD_RISK_TOO_LOW:
    "The selected target's reward/risk is below the risk engine floor.",
  RISK_NOT_APPROVED:
    "The risk engine did not approve this order. Check the rejections and try again.",
  IDEMPOTENCY_KEY_REQUIRED:
    "Cancelling a pending order needs an idempotency key. Reopen the action and try again.",
  // Order validation codes (preview rejections and worker results).
  STOPS_INVALID:
    "Stop loss and take profit must sit on the correct sides of the entry, at least the broker's stops level away.",
  PENDING_PRICE_INVALID:
    "A limit rests below the ask (buy) or above the bid (sell); a stop rests on the other side, beyond the stops level.",
  PRICE_PRECISION: "A price has more decimals than the broker allows.",
  RISK_EXCEEDED: "The stop-loss risk exceeds the server's per-trade risk limit.",
  DAILY_LOSS_LIMIT: "Today's loss limit would be exceeded. Only exits are allowed.",
  SPREAD_EXCEEDED: "The spread is wider than your limit.",
  VOLUME_EXCEEDS_LIMIT: "The volume exceeds the server's lot limit.",
  VOLUME_STEP: "The volume breaks the symbol's minimum, maximum or step.",
  POSITION_LIMIT: "The open-position limit is reached.",
  PENDING_ORDER_LIMIT: "The pending-order limit is reached.",
  EXPIRATION_INVALID: "The expiration is in the past.",
  EXPIRATION_UNSUPPORTED:
    "The broker does not allow an expiration on this symbol. Use good till cancelled.",
  SL_WIDENED:
    "The new stop is farther from entry than the current one. Allow a wider stop to confirm.",
  NOT_MANAGED: "Only positions and orders placed by this app can be changed here.",
};

// Plain-language text for a rejection `{ code, message }` from a preview or a
// command result.
export const rejectionText = (r: { code?: string; message?: string }): string =>
  (r.code && CODE_COPY[r.code]) || r.message || r.code || "Rejected";

// `data.execution_blockers` values the server's policy adds to an analysis.
const BLOCKER_COPY: Record<string, string> = {
  ECONOMIC_CALENDAR_UNAVAILABLE:
    "No economic calendar is configured, so news risk cannot be ruled out.",
  SYNTHETIC_MARKET: "The market data is simulated (mock broker); it never executes.",
  LEVELS_FAR_FROM_MARKET: "The proposed levels sit too far from the live price.",
  STRATEGY_LEVELS_CHANGED:
    "The AI altered the deterministic setup's levels instead of adopting them unchanged.",
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const first = error.detail?.errors?.[0];
    if (error.code === "VALIDATION_ERROR" && first) {
      const field = first.loc?.slice(1).join(".") || "request";
      return `${error.message}: ${field} — ${first.msg}`;
    }
    return CODE_COPY[error.code] ?? error.message;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}

// Normalises a $fetch failure into an ApiError. FastAPI puts structured errors
// in `detail` as { code, message, ... }; anything else falls back to text.
function toApiError(error: any): ApiError {
  const detail = error?.data?.detail;
  const status = error?.statusCode || error?.status || 0;
  if (detail && typeof detail === "object")
    return new ApiError(
      status,
      detail.code || "ERROR",
      detail.message || error.message,
      detail,
    );
  if (!status)
    return new ApiError(
      0,
      "NETWORK",
      "Cannot reach the API. Check its URL, CORS and that the server is running.",
    );
  return new ApiError(
    status,
    "ERROR",
    typeof detail === "string" ? detail : error.message,
  );
}

// ---- URL ---------------------------------------------------------------------

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

function validateBaseUrl(value: string): string {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash)
    throw new Error(
      "Use an API origin without credentials, query parameters or fragments.",
    );
  const localHttp = url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !localHttp)
    throw new Error("Use HTTPS, or HTTP on localhost for development.");
  return url.toString().replace(/\/$/, "");
}

// ---- Analysis eligibility ----------------------------------------------------

export interface Reason {
  code: string;
  message: string;
}

const TIMING = new Set(["ANALYSIS_EXPIRED", "ANALYSIS_REASSESS_REQUIRED"]);

// Reasons that do not depend on the clock: the server's list when present,
// otherwise derived from the analysis data.
function staticReasons(analysis: any): Reason[] {
  if (analysis.eligibility)
    return analysis.eligibility.blocking_reasons.filter(
      (r: Reason) => !TIMING.has(r.code),
    );
  const data = analysis.data ?? {};
  const blockers: Reason[] = (data.execution_blockers ?? []).map(
    (b: string) => ({ code: "ANALYSIS_BLOCKED", message: b }),
  );
  return data.proposed_side
    ? blockers
    : [
        {
          code: "NO_SETUP",
          message: "Analysis proposes no side (WAIT/NO_TRADE)",
        },
        ...blockers,
      ];
}

function timingReason(analysis: any, now: number): Reason | null {
  const expires = Date.parse(analysis.expires_at);
  const reassess = Date.parse(analysis.reassess_at);
  if (!Number.isFinite(expires) || !Number.isFinite(reassess))
    return {
      code: "ANALYSIS_EXPIRED",
      message: "Analysis validity is missing",
    };
  if (now >= expires)
    return {
      code: "ANALYSIS_EXPIRED",
      message: "Analysis valid_until has passed",
    };
  if (now >= reassess)
    return {
      code: "ANALYSIS_REASSESS_REQUIRED",
      message: "Analysis reassess_at has passed",
    };
  return null;
}

// Server eligibility is computed when the row was read, so timing is re-checked
// against the client clock; static reasons (no setup, blockers) are kept as-is.
export function blockingReasons(analysis: any, now = Date.now()): Reason[] {
  if (!analysis)
    return [{ code: "NO_ANALYSIS", message: "Analyse the market first." }];
  const timing = timingReason(analysis, now);
  const reasons = staticReasons(analysis);
  return timing ? [timing, ...reasons] : reasons;
}

export function reasonText(r: Reason): string {
  if (r.code === "ANALYSIS_BLOCKED")
    return (
      BLOCKER_COPY[r.message] ?? r.message.replaceAll("_", " ").toLowerCase()
    );
  if (r.code === "NO_SETUP") return "No trade setup was proposed.";
  return CODE_COPY[r.code] ?? r.message;
}

export function executionBlocker(
  analysis: any,
  now = Date.now(),
): string | null {
  const reasons = blockingReasons(analysis, now);
  return reasons.length ? reasons.map(reasonText).join(" ") : null;
}

// ---- Execution payloads ------------------------------------------------------

export type SizingType = "FIXED_LOTS" | "RISK_PERCENT" | "RISK_AMOUNT";

export interface ExecutionValues {
  sizingType: SizingType;
  sizingValue: string;
  tp: string;
  spread: string;
  deviation: string;
  orderType?: string;
  price?: string;
}

const SIZING: Record<SizingType, { field: string; label: string }> = {
  FIXED_LOTS: { field: "volume_lots", label: "a lot size" },
  RISK_PERCENT: { field: "risk_percent", label: "a risk percentage" },
  RISK_AMOUNT: { field: "risk_amount", label: "a risk amount" },
};

export function sizingBody(type: SizingType, raw: string): any {
  const { field, label } = SIZING[type];
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0)
    throw new Error(`Enter ${label} greater than zero.`);
  if (type === "RISK_PERCENT" && value > 100)
    throw new Error("Risk percentage cannot exceed 100.");
  return { type, [field]: value };
}

// Sizing, target and slippage limits for a v2 candidate order.
function orderLimits(values: ExecutionValues) {
  const limits = {
    sizing: sizingBody(values.sizingType, values.sizingValue),
    take_profit_index: Number(values.tp),
    max_spread_points: Number(values.spread),
    max_deviation_points: Number(values.deviation),
  };
  const spread = limits.max_spread_points;
  if (!Number.isFinite(spread) || spread <= 0)
    throw new Error("Enter a positive spread limit.");
  const deviation = limits.max_deviation_points;
  if (!Number.isInteger(deviation) || deviation < 0 || deviation > 1000)
    throw new Error("Deviation must be a whole number from 0 to 1,000.");
  return limits;
}

// v2 candidate order: side, order type and price come from the candidate, so
// only sizing, target and slippage limits travel.
export function candidatePayload(
  candidateId: string,
  connectionId: string,
  values: ExecutionValues,
): any {
  return {
    analysis_id: candidateId,
    connection_id: connectionId,
    ...orderLimits(values),
  };
}

// ---- Manual order ticket (trading screen) ------------------------------------

export type TicketKind = "MARKET" | "LIMIT" | "STOP";

export interface TicketValues {
  side: "BUY" | "SELL";
  kind: TicketKind;
  price: string;
  sl: string;
  tp: string;
  sizingType: SizingType;
  sizingValue: string;
  expiry: "GTC" | "DATE";
  // datetime-local value in device-local time
  expiration: string;
  spread: string;
  deviation: string;
}

export const orderTypeOf = (t: Pick<TicketValues, "side" | "kind">): string =>
  t.kind === "MARKET" ? "MARKET" : `${t.side}_${t.kind}`;

function positivePrice(raw: string, label: string): number {
  const value = Number(raw);
  if (!raw.trim() || !Number.isFinite(value) || value <= 0)
    throw new Error(`Enter a ${label} price.`);
  return value;
}

// POST /api/v2/orders/manual body. Throws a plain-language Error for input the
// server would refuse with a 422; broker and risk rules stay server-side.
export function manualPayload(connectionId: string, t: TicketValues): any {
  const pending = t.kind !== "MARKET";
  const body: any = {
    connection_id: connectionId,
    side: t.side,
    order_type: orderTypeOf(t),
    stop_loss: positivePrice(t.sl, "stop-loss"),
    take_profit: positivePrice(t.tp, "take-profit"),
    sizing: sizingBody(t.sizingType, t.sizingValue),
    max_spread_points: Number(t.spread),
    max_deviation_points: Number(t.deviation),
  };
  if (!Number.isFinite(body.max_spread_points) || body.max_spread_points <= 0)
    throw new Error("Enter a positive spread limit.");
  const deviation = body.max_deviation_points;
  if (!Number.isInteger(deviation) || deviation < 0 || deviation > 1000)
    throw new Error("Deviation must be a whole number from 0 to 1,000.");
  if (pending) {
    body.price = positivePrice(t.price, "order");
    if (t.expiry === "DATE") {
      const at = new Date(t.expiration);
      if (!t.expiration || Number.isNaN(at.getTime()))
        throw new Error("Choose when the pending order expires.");
      body.expiration = at.toISOString();
    } else body.expiration = null;
  }
  return body;
}

// ---- Connection ----------------------------------------------------------------

export interface ConnectionValues {
  connectionType: "demo" | "real";
  login: string;
  password: string;
  server: string;
  broker: string;
}

export function connectionBody(values: ConnectionValues): any {
  const login = Number(values.login);
  if (!Number.isInteger(login) || login <= 0)
    throw new Error("Enter your numeric MT5 account login.");
  if (!values.password)
    throw new Error("Enter the trading (not investor) password.");
  const server = values.server.trim();
  if (!server)
    throw new Error("Enter the exact server name from MT5’s login dialog.");
  return {
    connectionType: values.connectionType,
    connection_login: login,
    password: values.password,
    server,
    broker: values.broker.trim() || null,
  };
}

export interface ConnectionList {
  connections: any[];
  terminal: any;
}

// GET /mt5/connections reports one `terminal` for the whole worker; its `error`
// is the last login failure for `requested_connection_id` while it switches
// accounts, so it only applies to that connection while it is still inactive.
export function loginError(
  list: ConnectionList | null | undefined,
  id: string | undefined,
): string | null {
  const error = list?.terminal?.error;
  const row = list?.connections.find((c) => c.id === id);
  if (!error || !row || row.active) return null;
  if (list!.terminal.requested_connection_id !== id) return null;
  return typeof error === "string"
    ? error
    : error.message || JSON.stringify(error);
}

// ---- Client ------------------------------------------------------------------

interface RequestOptions {
  method?: string;
  body?: any;
  idempotencyKey?: string;
  signal?: AbortSignal;
  raw?: boolean;
  timeout?: number;
}

type Params = Record<string, unknown>;

const V1 = "/api/v1";
const V2 = "/api/v2";
const DEFAULT_TIMEOUT = 20_000;

const query = (params: Params) => {
  const pairs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return pairs.length ? "?" + pairs.join("&") : "";
};

const seg = encodeURIComponent;

// The API has no authentication; every data endpoint is scoped by the
// `connection_id` returned from POST /mt5/connections.
export class ApiClient {
  base: string;
  connectionId: string | null = null;

  constructor(base: string) {
    this.base = validateBaseUrl(base);
  }

  async request(
    path: string,
    {
      method = "GET",
      body,
      idempotencyKey,
      signal,
      raw,
      timeout = DEFAULT_TIMEOUT,
    }: RequestOptions = {},
  ): Promise<any> {
    const headers: Record<string, string> = {};
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    if (body && !(body instanceof FormData))
      headers["Content-Type"] = "application/json";
    const url = this.base + path;
    const options = {
      method,
      headers,
      body,
      signal: signal ?? AbortSignal.timeout(timeout),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      retry: 0,
    } as any;
    try {
      if (!raw) return await window.aurumFetch(url, options);
      const response = await window.aurumFetch.raw(url, options);
      return { status: response.status, data: response._data };
    } catch (error) {
      throw toApiError(error);
    }
  }

  // Unscoped v1 call; the connection travels in the body when needed.
  private send(path: string, options: RequestOptions = {}) {
    return this.request(V1 + path, options);
  }

  health() {
    return this.request("/health");
  }

  workerHealth() {
    return this.request(V2 + "/worker/health");
  }

  // Resolves to { status, data }: 201 when the terminal is already on this
  // account, 202 while the worker logs in (poll connections()).
  connect(body: any) {
    return this.send("/mt5/connections", { method: "POST", body, raw: true });
  }

  async connections(): Promise<ConnectionList> {
    const v = await this.send("/mt5/connections");
    return { connections: v?.connections ?? [], terminal: v?.terminal ?? null };
  }

  // The account and the symbol specification both come from GET /api/v2/account
  // (which replaced /api/v1/mt5/status and /mt5/symbols).
  status() {
    return this.account();
  }

  async symbols() {
    const v = await this.account();
    return { symbols: [v.symbol], specification: v.specification };
  }

  command(id: string) {
    return this.v2(`/commands/${seg(id)}`);
  }

  // ---- v2 ------------------------------------------------------------------
  // GETs carry connection_id in the query, POSTs in the body.

  private v2(path: string, params: Params = {}) {
    return this.request(
      V2 + path + query({ ...params, connection_id: this.connectionId }),
    );
  }

  private v2Post(path: string, body: any, options: RequestOptions = {}) {
    return this.request(V2 + path, { method: "POST", body, ...options });
  }

  regime(timeframe: string) {
    return this.v2("/market/regime", { timeframe });
  }

  features(timeframe: string) {
    return this.v2("/market/features", { timeframe });
  }

  strategies() {
    return this.request(V2 + "/strategies");
  }

  analyzeStrategy(id: string, timeframe: string) {
    return this.v2Post(`/strategies/${seg(id)}/analyze`, {
      connection_id: this.connectionId,
      timeframe,
    });
  }

  consensus(timeframe: string, horizon: number) {
    return this.v2Post("/analysis/consensus", {
      connection_id: this.connectionId,
      timeframe,
      horizon_minutes: horizon,
    });
  }

  validateRisk(body: any, signal?: AbortSignal) {
    return this.v2Post("/risk/validate", body, { signal });
  }

  previewCandidate(body: any, signal?: AbortSignal) {
    return this.v2Post("/orders/preview", body, { signal });
  }

  executeCandidate(body: any, key: string) {
    return this.v2Post("/orders/execute", body, { idempotencyKey: key });
  }

  // Exactly one target: a QUEUED command (200) or a broker pending order (202,
  // needs `key`).
  cancelV2(target: { command_id: string } | { pending_ticket: string }, key?: string) {
    return this.v2Post(
      "/orders/cancel",
      { connection_id: this.connectionId, ...target },
      { idempotencyKey: key },
    );
  }

  monitor() {
    return this.v2("/trades/monitor");
  }

  tradeHistory(params: {
    strategy?: string;
    outcome?: string;
    timeframe?: string;
    source?: string;
    limit?: number;
  }) {
    return this.v2("/trades/history", params);
  }

  // ---- Trading screen ------------------------------------------------------

  // status() and symbols() run in parallel on every refresh; they share one
  // in-flight request instead of fetching /account twice.
  private accountRequest: Promise<any> | null = null;

  account() {
    this.accountRequest ??= this.v2("/account").finally(() => {
      this.accountRequest = null;
    });
    return this.accountRequest;
  }

  // Closed candles, the forming candle and the live quote. `since` returns only
  // closed bars opened at or after it (incremental polling).
  candles(timeframe: string, count = 200, since?: number) {
    return this.v2("/market/candles", { timeframe, count, since });
  }

  positions() {
    return this.v2("/positions");
  }

  pendingOrders() {
    return this.v2("/orders/pending");
  }

  commands(params: { state?: string; kind?: string; limit?: number } = {}) {
    return this.v2("/commands", params);
  }

  previewManual(body: any, signal?: AbortSignal) {
    return this.v2Post("/orders/manual/preview", body, { signal });
  }

  placeManual(body: any, key: string) {
    return this.v2Post("/orders/manual", body, { idempotencyKey: key });
  }

  closePosition(ticket: string, body: any, key: string) {
    return this.v2Post(`/positions/${seg(ticket)}/close`, body, {
      idempotencyKey: key,
    });
  }

  changeProtection(ticket: string, body: any, key: string) {
    return this.request(V2 + `/positions/${seg(ticket)}/protection`, {
      method: "PATCH",
      body,
      idempotencyKey: key,
    });
  }
}
