"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Database, KeyRound, Radio, User } from "lucide-react";

import { useShell } from "@/components/ShellContext";
import DisplayScalePicker from "@/components/DisplayScalePicker";
import { ThemePicker } from "@/components/ThemeToggle";
import Topbar from "@/components/Topbar";
import useSystemHealth, { isBackendDown } from "@/hooks/useSystemHealth";
import { Card, PageBody } from "@/components/ui";
import { postData } from "@/lib/api";
import {
  fetchDbHealth,
  fetchDeviceUnits,
  fetchDevices,
  fetchMe,
  fetchMqttHealth,
  renameUnit,
  updateDevice,
} from "@/lib/devicesApi";
import { formatLastSeen } from "@/lib/deviceStatus";
import { formatDateTime, unitLabel } from "@/lib/format";
import { queryKeys } from "@/lib/queryKeys";
import { showApiError, showError, showSuccess } from "@/lib/toast";

export default function SettingsPage() {
  const { connected, lastMessageAt, openNav } = useShell();

  const meQuery = useQuery({ queryKey: queryKeys.me, queryFn: fetchMe });
  const mqttQuery = useQuery({
    queryKey: queryKeys.mqttHealth,
    queryFn: fetchMqttHealth,
    refetchInterval: 30000,
    // The broker connection lives in the MQTT worker process, so the API can
    // legitimately report "not connected" in a split deployment. Failing here
    // is informational, not an error worth retrying hard.
    retry: false,
  });
  const dbQuery = useQuery({
    queryKey: ["health", "db"],
    queryFn: fetchDbHealth,
    refetchInterval: 60000,
    retry: false,
  });

  // GET /devices/health/: shares HealthNotifier's cache entry and poll
  // (passive = no timer of its own). Undefined until its first answer.
  const health = useSystemHealth({ passive: true });

  const me = meQuery.data?.data;

  return (
    <>
      <Topbar
        section="Account"
        title="Settings"
        connected={connected}
        lastMessageAt={lastMessageAt}
        onMenuClick={openNav}
      />

      <PageBody>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card title="Profile" subtitle="Your portal account">
            <dl className="space-y-3 text-sm">
              <Row icon={User} label="Name" value={me?.name} />
              <Row icon={User} label="Email" value={me?.email} />
              <Row icon={KeyRound} label="Role" value={me?.role} />
              <Row icon={User} label="Department" value={me?.department} />
              <Row icon={User} label="Contact" value={me?.contact_number} />
            </dl>
          </Card>

          <Card title="System health" subtitle="Backend and ingestion status">
            <dl className="space-y-3 text-sm">
              <Row
                icon={Radio}
                label="Live stream"
                value={connected ? "Connected" : "Disconnected"}
                tone={connected ? "good" : "warn"}
              />
              <Row
                icon={Radio}
                label="Last push"
                value={lastMessageAt ? formatLastSeen(lastMessageAt) : "—"}
              />
              <Row
                icon={Radio}
                label="MQTT broker"
                value={
                  mqttQuery.isError
                    ? "Unavailable"
                    : mqttQuery.data?.connected
                      ? "Connected"
                      : "Not connected in this process"
                }
                tone={mqttQuery.data?.connected ? "good" : "warn"}
              />
              <Row
                icon={Database}
                label="Ingestion queue"
                value={
                  mqttQuery.data?.queue_depth === undefined || mqttQuery.data?.queue_depth < 0
                    ? "—"
                    : `${mqttQuery.data.queue_depth} message(s)`
                }
              />
              <Row
                icon={Database}
                label="Database"
                value={dbQuery.isError ? "Unreachable" : dbQuery.data?.database === "ok" ? "OK" : "—"}
                tone={dbQuery.data?.database === "ok" ? "good" : "warn"}
              />
              <PipelineRows health={health} />
            </dl>
          </Card>
        </div>

        <DeviceNameCard />

        <InverterNameCard />

        <Card title="Appearance" subtitle="Applies to this browser only">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-700">Colour theme</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Dark suits a control room or a night shift; System follows your
                operating system and switches with it.
              </p>
            </div>
            <ThemePicker />
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-(--border-solid) pt-5">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-700">Display size</p>
              <p className="mt-0.5 text-xs text-slate-500">
                Auto makes the UI more compact as the screen gets bigger
                (90% from 1440px, 85% from 1680px, 80% from 1920px, 67% on
                smart-TV browsers). Pick a fixed size to override it.
                Tip: open the portal with <span className="readout">?scale=80</span> to set it from a TV remote.
              </p>
            </div>
            <DisplayScalePicker />
          </div>
        </Card>

        <ChangePasswordCard />
      </PageBody>
    </>
  );
}

function DeviceNameCard() {
  const queryClient = useQueryClient();
  const [deviceId, setDeviceId] = useState("");
  const [name, setName] = useState("");
  const devicesQuery = useQuery({
    queryKey: queryKeys.devices.list(),
    queryFn: () => fetchDevices(),
  });
  const devices = devicesQuery.data ?? [];
  const selectedDevice = devices.find((device) => String(device.id) === deviceId);
  const renameMutation = useMutation({
    mutationFn: () => updateDevice(deviceId, { name: name.trim() }),
    onSuccess: async () => {
      showSuccess("Device name updated");
      await queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      await queryClient.invalidateQueries({ queryKey: ["comparison"] });
    },
    onError: (error) => showApiError(error, "Could not update the device name."),
  });

  const inputClass =
    "w-full rounded-lg border border-(--border-solid) bg-(--surface-solid) px-4 py-2.5 text-sm text-slate-900 outline-none focus:border-orange-400";

  return (
    <Card title="Device names" subtitle="Choose a device and edit the name shown across the portal">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (selectedDevice && name.trim()) renameMutation.mutate();
        }}
        className="grid max-w-xl gap-3 sm:grid-cols-2"
      >
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-600" htmlFor="rename-device">
            Device
          </label>
          <select
            id="rename-device"
            value={deviceId}
            onChange={(event) => {
              const nextId = event.target.value;
              setDeviceId(nextId);
              setName(devices.find((device) => String(device.id) === nextId)?.name ?? "");
            }}
            className={inputClass}
            disabled={devicesQuery.isLoading || devices.length === 0}
          >
            <option value="">{devicesQuery.isLoading ? "Loading devices…" : "Select a device"}</option>
            {devices.map((device) => (
              <option key={device.id} value={device.id}>{device.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-600" htmlFor="device-name">
            Device name
          </label>
          <input
            id="device-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={inputClass}
            disabled={!selectedDevice}
            maxLength={120}
          />
        </div>
        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={!selectedDevice || !name.trim() || name.trim() === selectedDevice.name || renameMutation.isPending}
            className="rounded-xl bg-solid px-5 py-2.5 text-sm font-semibold text-on-solid transition hover:opacity-90 disabled:opacity-50"
          >
            {renameMutation.isPending ? "Saving…" : "Save device name"}
          </button>
        </div>
      </form>
    </Card>
  );
}

function InverterNameCard() {
  const queryClient = useQueryClient();
  const [deviceId, setDeviceId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [name, setName] = useState("");
  const devicesQuery = useQuery({
    queryKey: queryKeys.devices.list(),
    queryFn: () => fetchDevices(),
  });
  const unitsQuery = useQuery({
    queryKey: queryKeys.devices.units(deviceId),
    queryFn: () => fetchDeviceUnits(deviceId),
    enabled: Boolean(deviceId),
  });
  const devices = devicesQuery.data ?? [];
  const units = unitsQuery.data?.units ?? [];
  const unit = units.find((u) => String(u.unit_id) === unitId);
  const current = unit?.name ?? "";

  const renameMutation = useMutation({
    mutationFn: (value) => renameUnit(deviceId, unitId, value),
    onSuccess: async (_, value) => {
      showSuccess(value ? "Inverter name updated" : "Inverter name reset");
      setName(value);
      await queryClient.invalidateQueries({ queryKey: queryKeys.devices.units(deviceId) });
    },
    onError: (error) => showApiError(error, "Could not update the inverter name."),
  });

  const inputClass =
    "w-full rounded-lg border border-(--border-solid) bg-(--surface-solid) px-4 py-2.5 text-sm text-slate-900 outline-none focus:border-orange-400";
  const labelClass = "mb-1.5 block text-xs font-semibold text-slate-600";

  return (
    <Card
      title="Inverter names"
      subtitle="Give any inverter a name of its own; it replaces “Inverter N” across the portal"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (unit && name.trim() !== current) renameMutation.mutate(name.trim());
        }}
        className="grid max-w-3xl gap-3 sm:grid-cols-3"
      >
        <div>
          <label className={labelClass} htmlFor="rename-unit-device">Device</label>
          <select
            id="rename-unit-device"
            value={deviceId}
            onChange={(event) => {
              setDeviceId(event.target.value);
              setUnitId("");
              setName("");
            }}
            className={inputClass}
            disabled={devicesQuery.isLoading || devices.length === 0}
          >
            <option value="">{devicesQuery.isLoading ? "Loading devices…" : "Select a device"}</option>
            {devices.map((device) => (
              <option key={device.id} value={device.id}>{device.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass} htmlFor="rename-unit">Inverter</label>
          <select
            id="rename-unit"
            value={unitId}
            onChange={(event) => {
              const next = event.target.value;
              setUnitId(next);
              setName(units.find((u) => String(u.unit_id) === next)?.name ?? "");
            }}
            className={inputClass}
            disabled={!deviceId || unitsQuery.isLoading || units.length === 0}
          >
            <option value="">
              {!deviceId
                ? "Select a device first"
                : unitsQuery.isLoading
                  ? "Loading inverters…"
                  : units.length === 0
                    ? "No inverters on this device"
                    : "Select an inverter"}
            </option>
            {units.map((u) => (
              <option key={u.unit_id} value={u.unit_id}>
                {u.name ? `${u.name} (Inverter ${u.unit_id})` : `Inverter ${u.unit_id}`}
                {u.serial_number ? ` · S/N ${u.serial_number}` : ""}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelClass} htmlFor="unit-name">Inverter name</label>
          <input
            id="unit-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={unit ? `Inverter ${unit.unit_id}` : ""}
            className={inputClass}
            disabled={!unit}
            maxLength={80}
          />
        </div>
        <div className="flex flex-wrap gap-2 sm:col-span-3">
          <button
            type="submit"
            disabled={!unit || !name.trim() || name.trim() === current || renameMutation.isPending}
            className="rounded-xl bg-solid px-5 py-2.5 text-sm font-semibold text-on-solid transition hover:opacity-90 disabled:opacity-50"
          >
            {renameMutation.isPending ? "Saving…" : "Save inverter name"}
          </button>
          {unit && current && (
            <button
              type="button"
              onClick={() => renameMutation.mutate("")}
              disabled={renameMutation.isPending}
              className="rounded-xl border border-(--border-solid) px-5 py-2.5 text-sm font-semibold text-slate-600 transition hover:text-slate-900 disabled:opacity-50"
            >
              Reset to “{unitLabel({ unit_id: unit.unit_id })}”
            </button>
          )}
        </div>
      </form>
    </Card>
  );
}

const PIPELINE_STATUS = {
  ok: ["OK", "good"],
  degraded: ["Degraded", "warn"],
  down: ["Down", "bad"],
};

/**
 * "Data pipeline" + "Connection issues" rows from GET /devices/health/ (the
 * same verdict the pop-ups use). The result is a value, never thrown:
 * { ok: true, data } or { ok: false, status } - see useSystemHealth.
 */
function PipelineRows({ health }) {
  const pipe = health?.ok ? health.data.pipeline : null;

  let pipeValue;
  let pipeTone;
  if (pipe) {
    [pipeValue, pipeTone] = PIPELINE_STATUS[pipe.status] ?? [String(pipe.status || "Unknown"), "warn"];
  } else if (!health) {
    pipeValue = "…";
  } else if (health.status === 404) {
    pipeValue = "Not available (backend too old)";
  } else if (isBackendDown(health)) {
    pipeValue = "Unreachable";
    pipeTone = "bad";
  } else {
    pipeValue = "Not available";
  }
  const pipeDetail = pipe
    ? `MQTT worker ${pipe.mqtt_worker} · broker ${pipe.broker} · HiveMQ bridge ${pipe.bridge} · cloud ${pipe.cloud}${
        pipe.last_message_at ? ` · last message ${formatDateTime(pipe.last_message_at)}` : ""
      }`
    : null;

  let issuesValue = null;
  let issuesTone;
  let issuesDetail = null;
  if (health?.ok) {
    const total = Number(health.data.issue_count) || 0;
    const serverIssues = Array.isArray(pipe?.issues) ? pipe.issues : [];
    const devices = Array.isArray(health.data.devices) ? health.data.devices : [];
    const affected = devices.filter((d) => d?.status === "issue");
    if (total === 0) {
      issuesValue = "None";
      issuesTone = "good";
    } else {
      issuesValue = `${total} (${serverIssues.length} server, ${total - serverIssues.length} logger)`;
      issuesTone = "warn";
      const names = [
        ...serverIssues.map((issue) => issue?.title).filter(Boolean),
        ...affected.map((d) => d.name || d.serial_number || `Device ${d.id}`),
      ];
      if (names.length) {
        issuesDetail = names.length > 6 ? `${names.slice(0, 6).join(", ")} +${names.length - 6} more` : names.join(", ");
      }
    }
  }

  return (
    <>
      <Row icon={Activity} label="Data pipeline" value={pipeValue} tone={pipeTone} detail={pipeDetail} />
      <Row icon={Activity} label="Connection issues" value={issuesValue} tone={issuesTone} detail={issuesDetail} />
    </>
  );
}

function Row({ icon: Icon, label, value, tone, detail }) {
  const toneClass =
    tone === "good"
      ? "text-green-600"
      : tone === "warn"
        ? "text-amber-600"
        : tone === "bad"
          ? "text-red-600"
          : "text-slate-900";
  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <dt className="flex items-center gap-2 text-slate-500">
          {Icon && <Icon size={15} className="text-slate-400" />}
          {label}
        </dt>
        <dd className={`text-right font-medium ${toneClass}`}>{value || "—"}</dd>
      </div>
      {detail && <p className="mt-0.5 text-right text-xs text-slate-500">{detail}</p>}
    </div>
  );
}

function ChangePasswordCard() {
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (newPassword !== confirm) {
      // Caught here rather than at the API, so the user is not told their new
      // password was rejected when the real problem was a typo in the repeat.
      showError("The new passwords do not match");
      return;
    }

    setSaving(true);
    try {
      await postData("/auth/change-password/", {
        old_password: oldPassword,
        new_password: newPassword,
      });
      showSuccess("Password changed");
      setOldPassword("");
      setNewPassword("");
      setConfirm("");
    } catch (error) {
      showApiError(error, "Could not change the password.");
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    "w-full rounded-lg border border-(--border-solid) bg-(--surface-solid) px-4 py-2.5 text-sm text-slate-900 outline-none focus:border-orange-400";

  return (
    <Card title="Change password" subtitle="You will stay signed in on this device">
      <form onSubmit={submit} className="grid max-w-xl gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-xs font-semibold text-slate-600">
            Current password
          </label>
          <input
            type="password"
            value={oldPassword}
            onChange={(event) => setOldPassword(event.target.value)}
            autoComplete="current-password"
            className={inputClass}
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-600">New password</label>
          <input
            type="password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            autoComplete="new-password"
            className={inputClass}
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-slate-600">
            Repeat new password
          </label>
          <input
            type="password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            autoComplete="new-password"
            className={inputClass}
          />
        </div>
        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={saving || !oldPassword || !newPassword}
            className="rounded-xl bg-solid px-5 py-2.5 text-sm font-semibold text-on-solid transition hover:opacity-90 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Update password"}
          </button>
        </div>
      </form>
    </Card>
  );
}
