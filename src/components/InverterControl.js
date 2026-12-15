"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Play, Power, ShieldAlert } from "lucide-react";

import { Card, EmptyState } from "@/components/ui";
import { fetchMe, fetchInverterCommands, sendInverterCommand } from "@/lib/devicesApi";
import { formatDateTime, unitLabel } from "@/lib/format";
import { queryKeys } from "@/lib/queryKeys";
import { showApiError, showSuccess } from "@/lib/toast";

/**
 * Remote start / shutdown for the inverters behind one datalogger.
 *
 * This operates real plant equipment, so:
 *   - it renders only for staff (the API enforces the same rule server-side);
 *   - every action goes through a confirmation dialog — no one-click shutdown;
 *   - "Success" is worded as what it is: the logger's Modbus write was
 *     acknowledged. Whether the inverter actually changed state is read from
 *     its telemetry afterwards, never assumed from the button.
 */

const ACTIONS = {
  start: {
    label: "Start",
    icon: Play,
    button:
      "border-[#16a34a] bg-[#16a34a] text-white hover:border-[#15803d] hover:bg-[#15803d]",
    iconMotion: "group-hover:translate-x-0.5 group-hover:scale-110",
    confirm: "bg-green-600 hover:bg-green-700",
    explain: "The inverter will be told to start and connect to the grid.",
  },
  shutdown: {
    label: "Shutdown",
    icon: Power,
    button:
      "border-[#dc2626] bg-[#dc2626] text-white hover:border-[#b91c1c] hover:bg-[#b91c1c]",
    iconMotion: "group-hover:animate-[power-pulse_0.9s_ease-in-out_infinite]",
    confirm: "bg-red-600 hover:bg-red-700",
    explain: "The inverter will stop generating and disconnect from the grid until started again.",
  },
};

const STATUS_STYLE = {
  pending: { label: "Pending", cls: "bg-slate-100 text-slate-600" },
  sent: { label: "Sent · awaiting logger", cls: "bg-blue-50 text-blue-700" },
  publish_failed: { label: "Not sent", cls: "bg-red-50 text-red-700" },
  success: { label: "Acknowledged", cls: "bg-green-50 text-green-700" },
  failed: { label: "Rejected", cls: "bg-red-50 text-red-700" },
};

function CommandStatus({ status }) {
  const style = STATUS_STYLE[status] || STATUS_STYLE.pending;
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${style.cls}`}>
      {style.label}
    </span>
  );
}

function ConfirmDialog({ pending, serial, busy, onCancel, onConfirm }) {
  if (!pending) return null;
  const action = ACTIONS[pending.cmd];
  const Icon = action.icon;
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="inv-cmd-title"
      aria-describedby="inv-cmd-detail"
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
    >
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm" aria-hidden="true" />
      <div className="relative w-full max-w-md overflow-hidden rounded-2xl border border-(--border-solid) bg-(--surface-solid) shadow-xl">
        <div className="flex items-start gap-3 border-b border-(--border-solid) px-5 py-4">
          <span className="mt-0.5 flex h-9 w-9 flex-none items-center justify-center rounded-full bg-orange-100 text-orange-600">
            <ShieldAlert className="h-4.5 w-4.5" />
          </span>
          <div className="min-w-0">
            <h2 id="inv-cmd-title" className="text-sm font-semibold tracking-tight text-slate-900">
              {action.label} inverter {pending.unitId}?
            </h2>
            <p className="mt-0.5 font-mono text-xs text-slate-500">{serial}</p>
          </div>
        </div>
        <div className="px-5 py-4">
          <p id="inv-cmd-detail" className="text-xs leading-relaxed text-slate-600">
            {action.explain} This acts on real equipment on site.
          </p>
          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              onClick={onConfirm}
              disabled={busy}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold text-white transition disabled:opacity-60 ${action.confirm}`}
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
              {busy ? "Sending…" : `Yes, ${action.label.toLowerCase()}`}
            </button>
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              autoFocus
              className="rounded-lg border border-(--border-solid) px-4 py-2.5 text-xs font-semibold text-slate-600 transition hover:bg-(--background-flat)"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function InverterControl({ deviceId, serial, units = [], unitId = null }) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(null); // { unitId, cmd }

  const meQuery = useQuery({ queryKey: queryKeys.me, queryFn: fetchMe, staleTime: 300000 });
  // /auth/me wraps the user as { success, status, data: {...} }.
  const isStaff = Boolean(meQuery.data?.data?.is_staff);

  const historyQuery = useQuery({
    queryKey: queryKeys.devices.commands(deviceId, unitId),
    queryFn: () => fetchInverterCommands(deviceId, unitId, 50),
    enabled: Boolean(deviceId) && isStaff,
    // Poll quickly only while a command is waiting for the logger's reply.
    refetchInterval: (query) =>
      (query.state.data?.results ?? []).some((c) => c.status === "sent") ? 4000 : 30000,
  });

  const mutation = useMutation({
    mutationFn: ({ unitId: target, cmd }) => sendInverterCommand(deviceId, target, cmd),
    onSuccess: (result) => {
      showSuccess(
        `${ACTIONS[result.cmd]?.label ?? result.cmd} sent to inverter ${result.unit_id} — waiting for the logger to confirm.`
      );
    },
    onError: (error) => showApiError(error, "Command could not be sent"),
    onSettled: () => {
      setPending(null);
      queryClient.invalidateQueries({ queryKey: ["devices", "commands", String(deviceId)] });
    },
  });

  if (!isStaff) return null;

  // On a unit page the target is fixed; on the logger page list every unit
  // that has ever reported (the backend refuses units it has never heard from).
  const targets =
    unitId != null
      ? [{ unit_id: Number(unitId) }]
      : [...units].sort((a, b) => a.unit_id - b.unit_id);
  const history = historyQuery.data?.results ?? [];

  return (
    <Card
      title="Inverter control"
      subtitle="Remote start / shutdown over MQTT · staff only"
    >
      {targets.length === 0 ? (
        <EmptyState
          className="h-32"
          title="No inverter has reported yet"
          hint="Controls appear once the datalogger reports at least one inverter."
        />
      ) : (
        <div className="divide-y divide-slate-100">
          {targets.map((unit) => (
            <div key={unit.unit_id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <div className="text-lg font-bold text-slate-900">{unitLabel(unit)}</div>
                {unit.serial_number && (
                  <div className="font-mono text-sm text-slate-400">{unit.serial_number}</div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {Object.entries(ACTIONS).map(([cmd, action]) => {
                  const Icon = action.icon;
                  return (
                    <button
                      key={cmd}
                      type="button"
                      disabled={mutation.isPending}
                      onClick={() => setPending({ unitId: unit.unit_id, cmd })}
                      className={`group relative inline-flex items-center gap-1.5 overflow-hidden rounded-lg border px-3.5 py-2 text-xs font-semibold transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 disabled:pointer-events-none disabled:opacity-50 ${action.button}`}
                    >
                      <Icon className={`relative h-3.5 w-3.5 transition-transform ${action.iconMotion}`} />
                      <span className="relative">{action.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-4 border-t border-(--border-solid) pt-3">
        <p className="hud-label mb-2">Recent commands</p>
        {history.length === 0 ? (
          <p className="text-xs text-slate-400">
            {historyQuery.isError ? "Could not load command history." : "No commands sent yet."}
          </p>
        ) : (
          <div className="scrollbar-thin max-h-56 overflow-auto pr-1">
            <table className="min-w-full text-xs">
              <tbody className="divide-y divide-slate-100">
                {history.map((c) => (
                  <tr key={c.id}>
                    <td className="whitespace-nowrap py-1.5 pr-3 text-slate-500">
                      {formatDateTime(c.created_at)}
                    </td>
                    <td className="whitespace-nowrap py-1.5 pr-3 font-semibold text-slate-800">
                      {ACTIONS[c.cmd]?.label ?? c.cmd} · inv {c.unit_id}
                    </td>
                    <td className="whitespace-nowrap py-1.5 pr-3">
                      <CommandStatus status={c.status} />
                    </td>
                    <td className="py-1.5 pr-3 text-slate-500" title={c.publish_error || c.response?.message || ""}>
                      {c.publish_error || c.response?.message || ""}
                    </td>
                    <td className="whitespace-nowrap py-1.5 text-slate-400">{c.requested_by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-[11px] text-slate-400">
          &ldquo;Acknowledged&rdquo; means the logger&rsquo;s Modbus write succeeded — confirm the
          inverter&rsquo;s actual state from its live power and status.
        </p>
      </div>

      <ConfirmDialog
        pending={pending}
        serial={serial}
        busy={mutation.isPending}
        onCancel={() => setPending(null)}
        onConfirm={() => mutation.mutate(pending)}
      />
    </Card>
  );
}
