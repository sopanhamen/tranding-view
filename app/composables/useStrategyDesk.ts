// v2 strategy desk store: the deterministic regime → consensus → risk → preview
// → owner-approval pipeline of /api/v2, plus its trade monitor and journal.
// It rides on the workspace session (same ApiClient and connection_id) and its
// shared toast/modal surfaces; nothing here is persisted.

import { reactive } from "vue";
import { useWorkspace } from "~/composables/useWorkspace";
import {
  candidatePayload,
  errorMessage,
  executionBlocker,
  isFinal,
  type ExecutionValues,
} from "~/utils/api";
import { esc, money, humanize, uuid, sleep } from "~/utils/format";

interface DeskState {
  // connection the loaded data belongs to; a change clears everything
  scope: string | null;
  tf: string;
  horizon: number;
  regime: any;
  features: any;
  marketBusy: boolean;
  marketError: string;
  registry: any;
  probes: Record<string, any>;
  probeErrors: Record<string, string>;
  consensus: any;
  consensusBusy: boolean;
  consensusError: string;
  order: ExecutionValues;
  risk: any;
  preview: any;
  checkBusy: boolean;
  checkError: string;
  command: any;
  monitor: any;
  monitorBusy: boolean;
  monitorError: string;
  history: any;
  historyBusy: boolean;
  historyError: string;
  filters: { strategy: string; outcome: string; timeframe: string; source: string };
}

const emptyOrder = (): ExecutionValues => ({
  sizingType: "RISK_PERCENT",
  sizingValue: "0.5",
  tp: "0",
  spread: "50",
  deviation: "20",
});

const desk = reactive<DeskState>({
  scope: null,
  tf: "M15",
  horizon: 240,
  regime: null,
  features: null,
  marketBusy: false,
  marketError: "",
  registry: null,
  probes: {},
  probeErrors: {},
  consensus: null,
  consensusBusy: false,
  consensusError: "",
  order: emptyOrder(),
  risk: null,
  preview: null,
  checkBusy: false,
  checkError: "",
  command: null,
  monitor: null,
  monitorBusy: false,
  monitorError: "",
  history: null,
  historyBusy: false,
  historyError: "",
  filters: { strategy: "", outcome: "", timeframe: "", source: "" },
});

const probeBusy = reactive(new Set<string>());
// One Idempotency-Key per operation + payload, reused on manual retry.
const keys = new Map<string, string>();

const {
  state,
  modalBusy,
  modalError,
  openModal,
  closeModal,
  toast,
  sessionBlocker,
  exposureBlocked,
} = useWorkspace();

// Data loaded for another connection must never be shown or acted on.
function inScope() {
  const id = state.connection?.id ?? null;
  if (desk.scope === id) return;
  desk.scope = id;
  desk.regime = desk.features = desk.consensus = null;
  desk.risk = desk.preview = desk.command = null;
  desk.monitor = desk.history = null;
  desk.probes = {};
  desk.probeErrors = {};
  desk.marketError = desk.consensusError = desk.checkError = "";
  desk.monitorError = desk.historyError = "";
  keys.clear();
}

function api() {
  inScope();
  if (!state.api) throw new Error("Connect your MT5 account first.");
  return state.api;
}

function keyFor(kind: string, body: any) {
  const signature = kind + JSON.stringify(body);
  if (!keys.has(signature)) keys.set(signature, uuid());
  return keys.get(signature)!;
}

// ---- Market: regime + features -------------------------------------------

async function loadMarket() {
  if (!state.api) return;
  const client = api();
  const tf = desk.tf;
  desk.marketBusy = true;
  try {
    const [regime, features] = await Promise.all([
      client.regime(tf),
      client.features(tf),
    ]);
    if (client !== state.api || tf !== desk.tf) return;
    desk.regime = regime;
    desk.features = features;
    desk.marketError = "";
  } catch (error) {
    if (client !== state.api) return;
    desk.marketError = errorMessage(error);
  } finally {
    desk.marketBusy = false;
  }
}

function setDeskTimeframe(tf: string) {
  if (desk.tf === tf) return;
  desk.tf = tf;
  desk.regime = desk.features = null;
  loadMarket();
}

// ---- Strategies ------------------------------------------------------------

async function loadStrategies() {
  if (!state.api) return;
  try {
    desk.registry = await api().strategies();
  } catch (error) {
    toast(errorMessage(error));
  }
}

// Informational: runs one strategy whatever the regime; nothing is stored.
async function probe(id: string) {
  probeBusy.add(id);
  try {
    desk.probes[id] = await api().analyzeStrategy(id, desk.tf);
    delete desk.probeErrors[id];
  } catch (error) {
    desk.probeErrors[id] = errorMessage(error);
  } finally {
    probeBusy.delete(id);
  }
}

// ---- Consensus → risk → preview → execute ---------------------------------

function resetReview() {
  desk.risk = null;
  desk.preview = null;
  desk.checkError = "";
}

async function runConsensus() {
  if (desk.consensusBusy) return;
  desk.consensusBusy = true;
  desk.consensusError = "";
  try {
    const result = await api().consensus(desk.tf, desk.horizon);
    desk.consensus = result;
    desk.command = null;
    desk.order = emptyOrder();
    resetReview();
    // The consensus already measured the regime; keep the panel in step.
    if (result.regime) desk.regime = { ...desk.regime, ...result.regime };
    toast(
      result.decision === "TRADE_CANDIDATE"
        ? "Trade candidate stored. Check risk before approving an order."
        : "Consensus says wait. Run it again after the next closed bar.",
    );
  } catch (error) {
    desk.consensusError = errorMessage(error);
  } finally {
    desk.consensusBusy = false;
  }
}

const candidate = () =>
  desk.consensus?.decision === "TRADE_CANDIDATE" ? desk.consensus : null;

// Why the current candidate cannot be sent, or null.
function candidateBlocker(): string | null {
  const c = candidate();
  if (!c) return "There is no trade candidate.";
  const session = sessionBlocker();
  if (session) return session;
  if (exposureBlocked())
    return "An execution outcome is unknown. Reconcile it before another entry.";
  if (c.analysis?.eligibility?.reserved_for || desk.command)
    return "This candidate is already used by an order. Run consensus again for another entry.";
  return executionBlocker(c.analysis, state.now);
}

function payload() {
  return candidatePayload(
    candidate().candidate_id,
    state.connection.id,
    desk.order,
  );
}

let checkController: AbortController | null = null;

// Risk engine first; the exact broker request is only previewed once approved.
async function checkCandidate() {
  checkController?.abort();
  const controller = (checkController = new AbortController());
  resetReview();
  desk.checkBusy = true;
  try {
    const body = payload();
    const client = api();
    const risk = await client.validateRisk(body, controller.signal);
    if (controller !== checkController) return;
    desk.risk = risk;
    if (risk.approved)
      desk.preview = await client.previewCandidate(body, controller.signal);
  } catch (error) {
    if (controller !== checkController) return;
    desk.checkError = errorMessage(error);
  } finally {
    if (controller === checkController) desk.checkBusy = false;
  }
}

function askExecute() {
  const blocker = candidateBlocker();
  if (blocker) {
    desk.checkError = blocker;
    return;
  }
  const order = desk.preview?.order ?? {};
  const send = desk.preview?.would_send ?? {};
  openModal({
    type: "confirm",
    title: `Approve ${send.side ?? order.side} ${humanize(send.order_type ?? order.order_type).toLowerCase()}?`,
    description: "Queues the candidate's order for the MT5 worker.",
    bodyHtml: `<div class="modal-summary">
      <div><span>Volume</span><strong>${money(send.volume ?? order.volume)} lots</strong></div>
      <div><span>Entry</span><strong>${money(send.price ?? order.requested_entry)}</strong></div>
      <div><span>Stop loss</span><strong>${money(send.sl ?? order.stop_loss)}</strong></div>
      <div><span>Take profit</span><strong>${money(send.tp ?? order.take_profit)}</strong></div>
    </div>
    <div class="notice">The risk engine runs again before queuing, and the worker re-checks with live broker data before it submits. A queued order is not a fill.</div>`,
    label: "Approve and queue order",
    onConfirm: execute,
  });
}

async function execute() {
  try {
    const blocker = candidateBlocker();
    if (blocker) throw new Error(blocker);
    const body = payload();
    modalBusy.value = true;
    const command = await api().executeCandidate(body, keyFor("EXECUTE", body));
    desk.command = command;
    closeModal();
    toast("Order queued. Waiting for the broker outcome.");
    followCommand(command.id);
  } catch (error) {
    modalBusy.value = false;
    modalError.value = errorMessage(error);
  }
}

// Poll the queued command until the worker reports a final state.
async function followCommand(id: string) {
  const until = Date.now() + 120_000;
  while (Date.now() < until && desk.command?.id === id && !isFinal(desk.command)) {
    await sleep(1500);
    if (!state.api || desk.command?.id !== id) return;
    try {
      desk.command = await state.api.command(id);
    } catch {
      // Keep the last known state; the monitor and Activity still show it.
    }
  }
}

// ---- Monitor ---------------------------------------------------------------

async function loadMonitor() {
  if (!state.api) return;
  const client = api();
  desk.monitorBusy = true;
  try {
    const monitor = await client.monitor();
    if (client !== state.api) return;
    desk.monitor = monitor;
    desk.monitorError = "";
  } catch (error) {
    if (client !== state.api) return;
    desk.monitorError = errorMessage(error);
  } finally {
    desk.monitorBusy = false;
  }
}

function askCancelCommand(command: any) {
  openModal({
    type: "confirm",
    title: "Cancel queued command?",
    description: `${humanize(command.kind)} · ${command.id}`,
    bodyHtml:
      '<p class="small muted">Only a command the worker has not claimed can be cancelled. A submitting or filled order cannot be cancelled here.</p>',
    label: "Cancel queued command",
    danger: true,
    onConfirm: async () => {
      try {
        modalBusy.value = true;
        await api().cancelV2({ command_id: command.id });
        closeModal();
        toast("Queued command cancelled before submission.");
        loadMonitor();
      } catch (error) {
        modalBusy.value = false;
        modalError.value = errorMessage(error);
      }
    },
  });
}

function askCancelPending(order: any) {
  openModal({
    type: "confirm",
    title: "Cancel pending order?",
    description: `${humanize(order.order_type)} ${money(order.volume)} lots at ${money(order.price)}`,
    bodyHtml: `<div class="notice">Order <span class="num">${esc(order.ticket)}</span> stays live until the broker confirms removal. If it fills first, the cancel ends rejected and you close the new position instead.</div>`,
    label: "Queue cancellation",
    danger: true,
    onConfirm: async () => {
      try {
        modalBusy.value = true;
        const target = { pending_ticket: String(order.ticket) };
        await api().cancelV2(target, keyFor("CANCEL_PENDING", target));
        closeModal();
        toast("Cancellation queued. The order stays live until the broker confirms.");
        loadMonitor();
      } catch (error) {
        modalBusy.value = false;
        modalError.value = errorMessage(error);
      }
    },
  });
}

// ---- Journal ---------------------------------------------------------------

async function loadJournal() {
  if (!state.api) return;
  const client = api();
  desk.historyBusy = true;
  try {
    const history = await client.tradeHistory({ ...desk.filters, limit: 100 });
    if (client !== state.api) return;
    desk.history = history;
    desk.historyError = "";
  } catch (error) {
    if (client !== state.api) return;
    desk.historyError = errorMessage(error);
  } finally {
    desk.historyBusy = false;
  }
}

export function useStrategyDesk() {
  inScope();
  return {
    desk,
    probeBusy,
    candidate,
    candidateBlocker,
    loadMarket,
    setDeskTimeframe,
    loadStrategies,
    probe,
    runConsensus,
    resetReview,
    checkCandidate,
    askExecute,
    loadMonitor,
    askCancelCommand,
    askCancelPending,
    loadJournal,
  };
}
