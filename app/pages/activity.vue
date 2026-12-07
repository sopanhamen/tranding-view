<script setup lang="ts">
import { computed } from "vue";
import { useWorkspace, sizingLabel } from "~/composables/useWorkspace";
import { short, download, datefmt, humanize } from "~/utils/format";
import { csv } from "~/utils/records";
import { codeText } from "~/utils/api";

const { state, refreshData, openModal, cancelQueued, toast } = useWorkspace();

const hasUnknown = computed(() =>
  state.commands.some((c) => c.state === "UNKNOWN"),
);

// One line that explains the row: the error, the broker ticket, or the request.
function detail(c: any): string {
  const r = c.result ?? {};
  if (r.error) return codeText(r.code) ?? r.error;
  if (r.position_ticket)
    return `Ticket ${r.position_ticket}${r.price ? " @ " + r.price : ""}`;
  if (r.broker_order) return `Order ${r.broker_order}`;
  const d = c.data ?? {};
  if (d.ticket) return `Ticket ${d.ticket}`;
  if (d.side)
    return `${d.side} ${humanize(d.order_type ?? "MARKET").toLowerCase()} · ${sizingLabel(d.sizing)}`;
  return "";
}

function exportHistory() {
  download(
    "aurum-history.csv",
    csv(
      state.commands.map((c: any) => ({
        id: c.id,
        kind: c.kind,
        state: c.state,
        created_at: c.created_at,
        updated_at: c.updated_at,
        code: c.result?.code ?? "",
        error: c.result?.error ?? "",
        broker_order: c.result?.broker_order ?? "",
        position_ticket: c.result?.position_ticket ?? c.data?.ticket ?? "",
      })),
      [
        "id",
        "kind",
        "state",
        "created_at",
        "updated_at",
        "code",
        "error",
        "broker_order",
        "position_ticket",
      ],
    ),
    "text/csv",
  );
  toast("Loaded command records exported.");
}

function askCancel(id: string) {
  openModal({
    type: "confirm",
    title: "Cancel queued command?",
    description:
      "Only a command that has not started submitting can be cancelled.",
    bodyHtml:
      '<p class="small muted">The server checks the command state under a lock. A submitting or filled order cannot be cancelled here.</p>',
    label: "Cancel queued command",
    danger: true,
    onConfirm: () => cancelQueued(id),
  });
}
</script>

<template>
  <div>
    <PageHeading
      title="Activity &amp; execution"
      desc="Follow each request all the way to its broker outcome."
    >
      <FormButton variant="ghost" icon="refresh" @click="refreshData()"
        >Refresh status</FormButton
      >
      <FormButton variant="ghost" @click="exportHistory"
        >Export commands</FormButton
      >
    </PageHeading>

    <div v-if="hasUnknown" class="status-banner red">
      <Icon name="info" />
      <div>
        <strong>Do not retry an unknown order</strong>
        <p>
          Check broker orders, deals and current positions using the request
          tag. The server blocks new entries until an operator resolves it.
        </p>
      </div>
    </div>

    <div class="page-grid">
      <div class="stack">
        <section v-if="state.commands.length" class="panel">
          <div class="panel-head">
            <h2>Execution commands</h2>
            <span class="tag">Server history</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Created</th>
                  <th>Operation</th>
                  <th>Outcome</th>
                  <th>Detail</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <tr v-for="c in state.commands" :key="c.id">
                  <td class="num nowrap">
                    {{ c.created_at ? datefmt(c.created_at) : "—" }}
                  </td>
                  <td>
                    {{ humanize(c.kind) }}<br /><span
                      class="num small subtle"
                      >{{ short(c.id) }}</span
                    >
                  </td>
                  <td>
                    <Badge :value="c.state" /><span
                      v-if="c.final === false"
                      class="spinner"
                      style="margin-left: 6px"
                      aria-label="In progress"
                    />
                  </td>
                  <td class="small muted">{{ detail(c) }}</td>
                  <td class="nowrap" style="text-align: right">
                    <FormButton
                      variant="ghost"
                      @click="openModal({ type: 'command-details', id: c.id })"
                      >Inspect</FormButton
                    >
                    <FormButton
                      v-if="c.state === 'QUEUED'"
                      variant="danger"
                      @click="askCancel(c.id)"
                      >Cancel queued</FormButton
                    >
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <HistoryMore kind="commands" />
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2>Audit trail</h2>
            <span class="small muted">UTC+7</span>
          </div>
          <ActivityList :events="state.events" />
          <HistoryMore kind="events" />
        </section>
      </div>

      <aside class="panel">
        <div class="panel-head">
          <h2>Read the state, not just the request</h2>
        </div>
        <div class="panel-body">
          <ul class="info-list">
            <li>
              <Icon name="clock" />
              <div>
                <strong>Queued / Preparing / Submitting</strong
                ><small>A request exists. A fill is not confirmed.</small>
              </div>
            </li>
            <li>
              <Icon name="plans" />
              <div>
                <strong>Placed</strong
                ><small
                  >A pending order is live at the broker. It later fills, is
                  cancelled or expires.</small
                >
              </div>
            </li>
            <li>
              <Icon name="check" />
              <div>
                <strong>Filled / Closed / Updated</strong
                ><small>The broker confirmed the operation.</small>
              </div>
            </li>
            <li>
              <Icon name="info" cls="negative" />
              <div>
                <strong>Unknown</strong
                ><small
                  >Outcome is uncertain. Inspect broker history; do not submit
                  it again.</small
                >
              </div>
            </li>
          </ul>
          <p class="hint" style="margin-top: 15px">
            Records are restored from the server on reconnect. Credentials stay
            in memory.
          </p>
        </div>
      </aside>
    </div>

    <AppFooter />
  </div>
</template>
