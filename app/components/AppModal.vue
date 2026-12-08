<template>
  <dialog
    ref="dlg"
    aria-labelledby="modal-title"
    @close="onDialogClose"
    @click="onDialogClick"
  >
    <template v-if="modal">
      <div class="modal-head">
        <div>
          <h2 id="modal-title">{{ title }}</h2>
          <p>{{ description }}</p>
        </div>
        <FormIconButton icon="close" label="Close dialog" @click="closeModal" />
      </div>

      <div class="modal-content">
        <!-- Connection -->
        <form v-if="type === 'settings'" novalidate @submit.prevent="doConnect">
          <div class="stack">
            <!-- <FormInput
              id="api-base"
              v-model="connBase"
              label="FastAPI base URL"
              help="Origin only, without /api/v1. The API’s CORS must allow this site’s origin."
              type="url"
              placeholder="http://localhost:8000"
              autocomplete="url"
            /> -->
            <FormField label="MT5 account type">
              <FormSegmented
                v-model="connMode"
                :options="CONN_MODES"
                aria-label="MT5 account type"
              />
            </FormField>
            <div class="form-grid">
              <FormInput
                id="mt5-login"
                v-model="connLogin"
                label="Account login"
                type="text"
                inputmode="numeric"
                placeholder="e.g. 12345678"
                autocomplete="off"
                spellcheck="false"
              />
              <FormPassword
                id="mt5-password"
                v-model="connPassword"
                label="Trading password"
                help="Not the investor password. Sent once; never kept in this page."
                autocomplete="off"
              />
              <FormInput
                id="mt5-server"
                v-model="connServer"
                label="Server"
                help="Exactly as shown in MT5’s login dialog."
                type="text"
                placeholder="e.g. Exness-MT5Trial7"
                autocomplete="off"
                spellcheck="false"
              />
              <FormInput
                id="mt5-broker"
                v-model="connBroker"
                label="Broker label"
                optional
                type="text"
                placeholder="e.g. Exness"
                maxlength="100"
                autocomplete="off"
              />
            </div>
            <div class="notice amber">
              <Icon name="shield" /> Connecting logs the worker’s terminal into
              this account but does not place a trade. If the worker is offline
              or still logging in you can browse history; trading stays paused
              until the account is active.
            </div>
            <FormCheckbox
              v-if="connMode === 'real'"
              v-model="connRealConfirm"
              style="margin-top: 12px"
              >I understand this connects to a real-money account.</FormCheckbox
            >
            <FormError :message="modalError" />
          </div>
        </form>

        <!-- Generic confirm -->
        <template v-else-if="type === 'confirm'">
          <!-- eslint-disable-next-line vue/no-v-html -->
          <div v-html="modalBodyHtml" />
          <FormError :message="modalError" />
        </template>
      </div>

      <div class="modal-footer">
        <FormButton variant="ghost" autofocus @click="closeModal"
          >Cancel</FormButton
        >

        <FormButton
          v-if="type === 'settings'"
          variant="primary"
          icon="plug"
          :loading="modalBusy"
          loading-text="Logging in…"
          @click="doConnect"
        >
          Connect backend
        </FormButton>

        <FormButton
          v-else-if="type === 'confirm'"
          :variant="modal?.danger ? 'danger' : 'primary'"
          :loading="modalBusy"
          @click="modal?.onConfirm"
          >{{ modal?.label }}</FormButton
        >
      </div>
    </template>
  </dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch, nextTick } from "vue";
import { useWorkspace, defaultBase } from "~/composables/useWorkspace";

const { state, modal, modalError, modalBusy, closeModal, connectApi } =
  useWorkspace();

const config = useRuntimeConfig();
const dlg = ref<HTMLDialogElement | null>(null);
const type = computed(() => modal.value?.type ?? "");
const modalBodyHtml = computed(
  () => (modal.value as { bodyHtml?: string } | null)?.bodyHtml,
);

// --- connection form state ---
const connBase = ref("");
const connMode = ref<"demo" | "real">("demo");
const connLogin = ref("");
const connPassword = ref("");
const connServer = ref("");
const connBroker = ref("");
const connRealConfirm = ref(false);
const CONN_MODES: { value: "demo" | "real"; label: string }[] = [
  { value: "demo", label: "Demo account" },
  { value: "real", label: "Real account" },
];

const title = computed(() => {
  const m = modal.value;
  if (!m) return "";
  if (m.type === "settings") return "Connect Your Trading Account";
  if (m.type === "confirm") return m.title;
  return "";
});

const description = computed(() => {
  const m = modal.value;
  if (!m) return "";
  if (m.type === "settings")
    return "Log the worker’s MT5 terminal into your account. The password is stored encrypted on the server.";
  if (m.type === "confirm") return m.description;
  return "";
});

function closeModalDialog() {
  if (dlg.value?.open) dlg.value.close();
  document.body.style.overflow = "";
}

function prepareSettingsModal() {
  // Prefill from the current API session, falling back to the demo
  // account from .env (NUXT_PUBLIC_DEMO_*).
  const c = state.connection;
  const pub = config.public;
  connBase.value = state.base || defaultBase(String(pub.apiBase || ""));
  connMode.value = c?.mode ?? state.connectMode;
  connLogin.value = c?.login ? String(c.login) : String(pub.demoLogin || "");
  connPassword.value = String(pub.demoPassword || "");
  connServer.value = c?.server || String(pub.demoServer || "");
  connBroker.value = c?.broker ?? "";
  connRealConfirm.value = false;
}

// Reset form fields each time a modal opens.
watch(
  () => modal.value,
  async (m) => {
    if (!m) {
      closeModalDialog();
      return;
    }
    if (m.type === "settings") prepareSettingsModal();
    await nextTick();
    if (dlg.value && !dlg.value.open) dlg.value.showModal();
    document.body.style.overflow = "hidden";
  },
  { immediate: true },
);

function onDialogClose() {
  document.body.style.overflow = "";
  if (modal.value) closeModal();
}

function onDialogClick(e: MouseEvent) {
  if (e.target !== dlg.value) return;
  const r = dlg.value!.getBoundingClientRect();
  if (
    e.clientX < r.left ||
    e.clientX > r.right ||
    e.clientY < r.top ||
    e.clientY > r.bottom
  )
    closeModal();
}

// --- action handlers ---
function doConnect() {
  if (connMode.value === "real" && !connRealConfirm.value) {
    modalError.value = "Confirm the real-account connection before continuing.";
    return;
  }
  connectApi({
    base: connBase.value.trim(),
    connectionType: connMode.value,
    login: connLogin.value,
    password: connPassword.value,
    server: connServer.value,
    broker: connBroker.value,
  });
}
</script>
