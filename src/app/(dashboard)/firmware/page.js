"use client";

import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  CircleSlash,
  Download,
  FileText,
  FileUp,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  Square,
  Undo2,
  UploadCloud,
  X,
  XCircle,
} from "lucide-react";

import { useShell } from "@/components/ShellContext";
import Topbar from "@/components/Topbar";
import { Card, EmptyState, ErrorState, LoadingBlock, PageBody } from "@/components/ui";
import { useDevices } from "@/hooks/useDevices";
import {
  createOtaCampaign,
  downloadFirmware,
  downloadFirmwareAsset,
  fetchFirmwareReleases,
  fetchMe,
  fetchOtaCampaign,
  fetchOtaCampaigns,
  fetchOtaJobEvents,
  otaCampaignAction,
  uploadFirmwareRelease,
} from "@/lib/devicesApi";
import { baseName, inspectFile, isFirmwareFile, KIND_LABEL } from "@/lib/espImage";
import { computeStatus } from "@/lib/deviceStatus";
import { formatDateTime } from "@/lib/format";
import { queryKeys } from "@/lib/queryKeys";
import { showApiError, showSuccess } from "@/lib/toast";

// ---------------------------------------------------------------------------
// Presentation helpers
// ---------------------------------------------------------------------------

const STATE_STYLE = {
  queued: { label: "Queued", cls: "bg-slate-100 text-slate-600 ring-slate-200" },
  requested: { label: "Waiting for logger", cls: "bg-sky-50 text-sky-700 ring-sky-200" },
  downloading: { label: "Downloading", cls: "bg-blue-50 text-blue-700 ring-blue-200" },
  verifying: { label: "Verifying", cls: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  installing: { label: "Installing", cls: "bg-violet-50 text-violet-700 ring-violet-200" },
  rebooting: { label: "Rebooting", cls: "bg-violet-50 text-violet-700 ring-violet-200" },
  success: { label: "Updated", cls: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  rollback: { label: "Rolled back", cls: "bg-amber-50 text-amber-700 ring-amber-200" },
  failed: { label: "Failed", cls: "bg-red-50 text-red-700 ring-red-200" },
  cancelled: { label: "Cancelled", cls: "bg-slate-100 text-slate-500 ring-slate-200" },
  skipped: { label: "Already current", cls: "bg-slate-100 text-slate-500 ring-slate-200" },
};

const CAMPAIGN_STYLE = {
  running: "bg-blue-50 text-blue-700 ring-blue-200",
  paused: "bg-amber-50 text-amber-700 ring-amber-200",
  cancelled: "bg-slate-100 text-slate-500 ring-slate-200",
  completed: "bg-emerald-50 text-emerald-700 ring-emerald-200",
};

const ACTIVE = new Set(["requested", "downloading", "verifying", "installing", "rebooting"]);

function Chip({ cls, children }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${cls}`}>
      {children}
    </span>
  );
}

function StateChip({ state }) {
  const s = STATE_STYLE[state] || { label: state, cls: STATE_STYLE.queued.cls };
  return (
    <Chip cls={s.cls}>
      {ACTIVE.has(state) && <Loader2 size={11} className="animate-spin" />}
      {s.label}
    </Chip>
  );
}

function Bar({ value, tone = "bg-blue-500" }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
      <div className={`h-full rounded-full ${tone} transition-[width] duration-500`} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

// Online = the gateway's own status topic / MQTT Last Will when it reports
// one; otherwise whether telemetry arrived recently.
// Data that arrived AFTER an "offline" Last Will beats it: a reconnect can
// race the broker firing the old session's will, leaving a stale "offline".
const FRESH_MS = 20 * 60 * 1000;
function linkOf(d) {
  const heard = d.last_heard_at ? new Date(d.last_heard_at).getTime() : 0;
  const fresh = heard && Date.now() - heard < FRESH_MS;
  if (d.link_state === "online") return { online: true, since: d.link_state_since };
  if (d.link_state === "offline") {
    const since = d.link_state_since ? new Date(d.link_state_since).getTime() : 0;
    if (fresh && heard > since) return { online: true, since: d.last_heard_at };
    return { online: false, since: d.link_state_since };
  }
  return { online: computeStatus(d) === "live" || Boolean(fresh), since: d.last_heard_at };
}

function ago(ts) {
  if (!ts) return "";
  const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}

function LinkBadge({ device }) {
  const { online, since } = linkOf(device);
  return (
    <span
      title={since ? `${online ? "Online" : "Offline"} since ${formatDateTime(since)}` : undefined}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${
        online ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-red-50 text-red-600 ring-red-200"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${online ? "bg-emerald-500" : "bg-red-500"}`} />
      {online ? "Online" : `Offline${since ? ` · ${ago(since)}` : ""}`}
    </span>
  );
}

const fmtBytes = (n) =>
  n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`;

const inputCls =
  "w-full rounded-lg border border-(--border-solid) bg-(--surface-solid) px-3 py-2 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-blue-400/40";
const btn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50";
const btnPrimary = `${btn} bg-blue-600 text-white hover:bg-blue-500`;
const btnGhost = `${btn} bg-slate-100 text-slate-700 hover:bg-slate-200`;
const btnDanger = `${btn} bg-red-600 text-white hover:bg-red-500`;

// ---------------------------------------------------------------------------
// Releases
// ---------------------------------------------------------------------------

const EXPECTED_CHIP = "esp32s3";

function UploadRelease({ onUploaded, children }) {
  const qc = useQueryClient();
  const filesRef = useRef(null);
  const folderRef = useRef(null);
  const [items, setItems] = useState([]); // { file, path, info }
  const [drag, setDrag] = useState(false);
  const [version, setVersion] = useState("");
  const [hw, setHw] = useState("V1");
  const [notes, setNotes] = useState("");
  const [signature, setSignature] = useState("");
  const [pct, setPct] = useState(0);

  const addFiles = async (list) => {
    const incoming = Array.from(list)
      .map((file) => ({ file, path: file.webkitRelativePath || file.relativePath || file.name }))
      .filter(({ path }) => isFirmwareFile(path));
    const inspected = await Promise.all(incoming.map(async (x) => ({ ...x, info: await inspectFile(x.file, x.path) })));
    setItems((prev) => {
      const seen = new Set(prev.map((x) => x.path));
      return [...prev, ...inspected.filter((x) => !seen.has(x.path))];
    });
  };

  const apps = items.filter((x) => x.info.kind === "app");
  const hasZip = items.some((x) => x.info.kind === "zip");
  const app = apps[0]?.info;
  const wrongChip = apps.some((x) => x.info.chip && x.info.chip !== EXPECTED_CHIP);
  const problem =
    !items.length
      ? null
      : wrongChip
        ? `App image is built for ${apps.find((x) => x.info.chip !== EXPECTED_CHIP).info.chip}, loggers are ESP32-S3`
        : apps.length > 1
          ? "More than one app image — keep only one build"
          : !apps.length && !hasZip
            ? "No app image found — add build/<project>.bin"
            : null;

  const reset = () => {
    setItems([]);
    setVersion("");
    setNotes("");
    setSignature("");
    setPct(0);
    if (filesRef.current) filesRef.current.value = "";
    if (folderRef.current) folderRef.current.value = "";
  };

  const upload = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      items.forEach(({ file, path }) => {
        fd.append("files", file, baseName(path));
        fd.append("paths", path);
      });
      if (version.trim()) fd.append("version", version.trim());
      fd.append("hardware_revision", hw.trim() || "V1");
      if (notes.trim()) fd.append("notes", notes.trim());
      if (signature.trim()) fd.append("signature", signature.trim());
      return uploadFirmwareRelease(fd, (e) => e.total && setPct(Math.round((100 * e.loaded) / e.total)));
    },
    onSuccess: (r) => {
      showSuccess(`Release ${r.version} uploaded (${1 + (r.assets?.length ?? 0)} files)`);
      reset();
      qc.invalidateQueries({ queryKey: queryKeys.ota.releases });
      onUploaded?.(r.id);
    },
    onError: (e) => {
      setPct(0);
      showApiError(e, "Upload failed");
    },
  });

  return (
    <div
      className="relative"
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        addFiles(e.dataTransfer.files);
      }}
    >
      <Card
        title="Firmware releases"
        subtitle="ESP32-S3 builds. Only the app image goes over the air — drop files anywhere on this card"
        actions={
          <div className="flex gap-2">
            <button type="button" className={`${btnPrimary} py-1.5`} onClick={() => filesRef.current?.click()}>
              <UploadCloud size={13} /> Upload firmware
            </button>
            <button
              type="button"
              className={`${btnGhost} py-1.5`}
              title="Pick the ESP-IDF build folder — only firmware files are taken from it"
              onClick={() => folderRef.current?.click()}
            >
              <FolderOpen size={13} /> Build folder
            </button>
          </div>
        }
      >
        <div className="space-y-4">
        <input
          ref={filesRef}
          type="file"
          multiple
          accept=".bin,.zip,.json,.sig,application/octet-stream,application/zip"
          className="hidden"
          onChange={(e) => addFiles(e.target.files)}
        />
        <input
          ref={folderRef}
          type="file"
          // eslint-disable-next-line react/no-unknown-property
          webkitdirectory=""
          directory=""
          multiple
          className="hidden"
          onChange={(e) => addFiles(e.target.files)}
        />

      {items.length > 0 && (
        <div className="rounded-lg border border-(--border-solid)">
          <ul className="divide-y divide-(--border-solid)">
            {items.map((x) => {
              const isApp = x.info.kind === "app";
              const chipBad = x.info.chip && x.info.chip !== EXPECTED_CHIP && ["app", "bootloader", "merged_image"].includes(x.info.kind);
              return (
                <li key={x.path} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <FileText size={16} className={isApp ? "text-blue-600" : "text-slate-400"} />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate ${isApp ? "font-semibold text-slate-900" : "text-slate-700"}`}>{x.path}</span>
                    <span className={`block text-[11px] ${chipBad ? "font-semibold text-red-600" : isApp ? "text-blue-600" : "text-slate-500"}`}>
                      {KIND_LABEL[x.info.kind]}
                      {x.info.chip && ` · ${x.info.chip}`}
                      {x.info.version && ` · v${x.info.version.replace(/^v/i, "")}`}
                      {x.info.project && ` · ${x.info.project}`}
                    </span>
                  </span>
                  <span className="text-[11px] tabular-nums text-slate-500">{fmtBytes(x.file.size)}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${x.path}`}
                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    onClick={() => setItems((prev) => prev.filter((y) => y.path !== x.path))}
                  >
                    <X size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
          {problem && (
            <p className="flex items-center gap-1.5 border-t border-(--border-solid) px-3 py-2 text-xs font-medium text-red-600">
              <ShieldAlert size={13} /> {problem}
            </p>
          )}
        </div>
      )}

      {items.length > 0 && (
        <form
          className="grid gap-3 @3xl:grid-cols-[0.6fr_0.5fr_1.4fr_auto_auto] @3xl:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem) upload.mutate();
          }}
        >
          <label className="block">
            <span className="hud-label mb-1 block">Version</span>
            <input className={inputCls} placeholder={app?.version || "from BIN"} value={version} onChange={(e) => setVersion(e.target.value)} />
          </label>
          <label className="block">
            <span className="hud-label mb-1 block">HW rev</span>
            <input className={inputCls} value={hw} onChange={(e) => setHw(e.target.value)} />
          </label>
          <label className="block">
            <span className="hud-label mb-1 block">Notes</span>
            <input className={inputCls} placeholder="What changed in this build" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
          <button type="button" className={btnGhost} onClick={reset} disabled={upload.isPending}>
            Clear
          </button>
          <button type="submit" className={btnPrimary} disabled={Boolean(problem) || upload.isPending}>
            {upload.isPending ? <Loader2 size={14} className="animate-spin" /> : <UploadCloud size={14} />}
            {upload.isPending ? `Uploading ${pct}%` : "Upload release"}
          </button>
          <details className="@3xl:col-span-5">
            <summary className="cursor-pointer text-xs text-slate-500">
              Signature text (optional — or add the .sig file)
            </summary>
            <textarea className={`${inputCls} mt-2 font-mono text-xs`} rows={2} value={signature} onChange={(e) => setSignature(e.target.value)} />
          </details>
        </form>
      )}
          {children}
        </div>
      </Card>
      {drag && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-blue-500 bg-blue-500/10 backdrop-blur-[1px]">
          <span className="flex items-center gap-2 rounded-lg bg-(--surface-solid) px-3 py-2 text-sm font-semibold text-blue-600 shadow">
            <UploadCloud size={16} /> Drop to add firmware files
          </span>
        </div>
      )}
    </div>
  );
}

function ReleasesTable({ releases, onUse }) {
  const [busy, setBusy] = useState(null);
  const dl = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      showApiError(e, "Download failed");
    } finally {
      setBusy(null);
    }
  };
  if (!releases.length)
    return <EmptyState icon={FileUp} title="No firmware uploaded yet" hint="Click Upload firmware, or drop the build files on this card." className="h-24" />;
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-[11px] uppercase tracking-wider text-slate-500">
          <tr className="border-b border-(--border-solid)">
            <th className="py-2 pr-4 font-semibold">Version</th>
            <th className="py-2 pr-4 font-semibold">Files</th>
            <th className="py-2 pr-4 font-semibold">SHA-256 (app)</th>
            <th className="py-2 pr-4 font-semibold">Uploaded</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody>
          {releases.map((r) => {
            const mismatch = r.embedded_version && r.embedded_version !== r.version;
            return (
              <tr key={r.id} className="border-b border-(--border-solid) align-top last:border-0">
                <td className="py-2.5 pr-4">
                  <div className="font-semibold text-slate-900">{r.version}</div>
                  <div className="text-[11px] text-slate-500">
                    {r.chip || "esp32"} · {r.hardware_revision}
                    {r.signed && " · signed"}
                  </div>
                  {r.notes && <div className="mt-0.5 max-w-[220px] truncate text-[11px] text-slate-500">{r.notes}</div>}
                  {mismatch && (
                    <div className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-amber-600">
                      <ShieldAlert size={11} /> BIN says {r.embedded_version}
                    </div>
                  )}
                </td>
                <td className="py-2.5 pr-4">
                  <ul className="space-y-1 text-[12px]">
                    <li>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 font-medium text-blue-600 hover:underline"
                        onClick={() => dl(`r${r.id}`, () => downloadFirmware(r.id, r.file_name))}
                      >
                        {busy === `r${r.id}` ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                        {r.file_name || "app.bin"}
                      </button>
                      <span className="ml-1.5 text-slate-500">app · {fmtBytes(r.file_size)} · OTA</span>
                    </li>
                    {(r.assets ?? []).map((a) => (
                      <li key={a.id}>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1.5 text-slate-700 hover:text-blue-600 hover:underline"
                          onClick={() => dl(`a${a.id}`, () => downloadFirmwareAsset(r.id, a.id, baseName(a.file_name)))}
                        >
                          {busy === `a${a.id}` ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                          {baseName(a.file_name)}
                        </button>
                        <span className="ml-1.5 text-slate-500">
                          {a.kind.replace("_", " ")} · {fmtBytes(a.file_size)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-500" title={r.sha256}>
                  {r.sha256.slice(0, 12)}…
                </td>
                <td className="py-2.5 pr-4 text-[12px] text-slate-500">
                  {formatDateTime(r.created_at)}
                  <div>{r.uploaded_by}</div>
                </td>
                <td className="py-2.5 text-right">
                  <button type="button" className={btnGhost} onClick={() => onUse(r.id)}>
                    Roll out
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// New campaign
// ---------------------------------------------------------------------------

function NewCampaign({ releases, releaseId, setReleaseId, busyDeviceIds, onCreated }) {
  const devicesQuery = useDevices();
  const devices = useMemo(
    () => (devicesQuery.data ?? []).filter((d) => !d.is_hidden).sort((a, b) => a.serial_number.localeCompare(b.serial_number)),
    [devicesQuery.data]
  );
  const [picked, setPicked] = useState(() => new Set());
  const [search, setSearch] = useState("");
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [chunk, setChunk] = useState(4096);
  const [parallel, setParallel] = useState(5);
  const [skipCurrent, setSkipCurrent] = useState(true);
  const [confirming, setConfirming] = useState(false);

  const release = releases.find((r) => String(r.id) === String(releaseId));
  const eligible = devices.filter((d) => !busyDeviceIds.has(d.id));
  const q = search.trim().toLowerCase();
  const visible = devices.filter(
    (d) =>
      (!onlineOnly || linkOf(d).online) &&
      (!q || [d.name, d.serial_number, d.city].some((v) => (v || "").toLowerCase().includes(q)))
  );
  const visibleEligible = visible.filter((d) => !busyDeviceIds.has(d.id));
  // Always an explicit list of IDs: what is ticked is exactly what is updated.
  const targets = eligible.filter((d) => picked.has(d.id));
  const allTicked = eligible.length > 0 && targets.length === eligible.length;
  const visibleAllTicked = visibleEligible.length > 0 && visibleEligible.every((d) => picked.has(d.id));
  const visibleSomeTicked = visibleEligible.some((d) => picked.has(d.id));

  const create = useMutation({
    mutationFn: () =>
      createOtaCampaign({
        release: Number(releaseId),
        devices: targets.map((d) => d.id),
        chunk_size: Number(chunk),
        max_parallel: Number(parallel),
        skip_if_current: skipCurrent,
        name: `${release?.version} → ${allTicked ? "all loggers" : `${targets.length} logger${targets.length === 1 ? "" : "s"}`}`,
        confirm: true,
      }),
    onSuccess: (c) => {
      showSuccess(`Update started for ${c.total} logger${c.total === 1 ? "" : "s"}`);
      setConfirming(false);
      setPicked(new Set());
      onCreated(c.id);
    },
    onError: (e) => {
      setConfirming(false);
      showApiError(e, "Could not start the update");
    },
  });

  const toggle = (id) =>
    setPicked((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const setVisible = (on) =>
    setPicked((prev) => {
      const next = new Set(prev);
      visibleEligible.forEach((d) => (on ? next.add(d.id) : next.delete(d.id)));
      return next;
    });

  return (
    <div className="space-y-4">
      <div className="grid gap-3 @3xl:grid-cols-[1.4fr_0.5fr_0.5fr] @3xl:items-end">
        <label className="block">
          <span className="hud-label mb-1 block">1 · Firmware</span>
          <select
            className={inputCls}
            value={releaseId ?? ""}
            disabled={!releases.length}
            onChange={(e) => setReleaseId(e.target.value)}
          >
            <option value="" disabled>
              {releases.length ? "Choose a release…" : "Upload a release above first"}
            </option>
            {releases.map((r) => (
              <option key={r.id} value={r.id}>
                {r.version} — {r.chip || "esp32"} — {r.hardware_revision} — {fmtBytes(r.file_size)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="hud-label mb-1 block">Chunk size</span>
          <select className={inputCls} value={chunk} onChange={(e) => setChunk(e.target.value)}>
            {[1024, 2048, 4096, 8192].map((n) => (
              <option key={n} value={n}>
                {n / 1024} KB
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="hud-label mb-1 block">Loggers at once</span>
          <input
            type="number"
            min={1}
            max={500}
            className={inputCls}
            value={parallel}
            onChange={(e) => setParallel(e.target.value)}
          />
        </label>
      </div>

      <div>
        <span className="hud-label mb-1 block">2 · Loggers to update</span>
        <div className="rounded-lg border border-(--border-solid)">
          <div className="flex flex-wrap items-center gap-3 border-b border-(--border-solid) px-3 py-2">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-900">
              <input
                type="checkbox"
                className="h-4 w-4 accent-blue-600"
                disabled={!visibleEligible.length}
                checked={visibleAllTicked}
                ref={(el) => el && (el.indeterminate = visibleSomeTicked && !visibleAllTicked)}
                onChange={() => setVisible(!visibleAllTicked)}
              />
              {q || onlineOnly ? `Select all shown (${visibleEligible.length})` : `Select all loggers (${eligible.length})`}
            </label>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  className="w-48 rounded-lg border border-(--border-solid) bg-(--surface-solid) py-1.5 pl-7 pr-2 text-xs text-slate-900 outline-none focus:ring-2 focus:ring-blue-400/40"
                  placeholder="Search name, serial, city"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <button
                type="button"
                aria-pressed={onlineOnly}
                onClick={() => setOnlineOnly((v) => !v)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 transition ${
                  onlineOnly ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "text-slate-500 ring-(--border-solid) hover:text-slate-700"
                }`}
              >
                Online only
              </button>
              <span className="text-xs tabular-nums text-slate-500">
                <span className="text-emerald-600">{devices.filter((d) => linkOf(d).online).length} online</span>
                {" · "}
                <span className="text-red-600">{devices.filter((d) => !linkOf(d).online).length} offline</span>
                {" · "}
                {targets.length} of {eligible.length} selected
              </span>
            </div>
          </div>
          {devicesQuery.isLoading ? (
            <LoadingBlock className="h-24" />
          ) : !visible.length ? (
            <p className="px-3 py-6 text-center text-xs text-slate-500">No loggers match.</p>
          ) : (
            <ul className="scroll-thin grid max-h-80 gap-px overflow-y-auto @2xl:grid-cols-2 @5xl:grid-cols-3">
              {visible.map((d) => {
              const busy = busyDeviceIds.has(d.id);
              const current = d.firmware_reported || d.firmware_version || "—";
              const same =
                release && current.replace(/^v/i, "") === release.version.replace(/^v/i, "");
              const checked = picked.has(d.id);
              return (
                <li key={d.id}>
                  <label
                    className={`flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-slate-50 ${busy ? "cursor-not-allowed opacity-50" : ""}`}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-blue-600"
                      disabled={busy}
                      checked={checked}
                      onChange={() => toggle(d.id)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-slate-900">{d.name && d.name !== "Unnamed" ? d.name : d.serial_number}</span>
                      <span className="block truncate text-[11px] text-slate-500">{d.serial_number}</span>
                    </span>
                    <span className={`text-[11px] tabular-nums ${same ? "text-emerald-600" : "text-slate-500"}`}>
                      {busy ? "updating" : current}
                    </span>
                    <LinkBadge device={d} />
                  </label>
                </li>
              );
            })}
            </ul>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-xs text-slate-600">
          <input type="checkbox" className="accent-blue-600" checked={skipCurrent} onChange={(e) => setSkipCurrent(e.target.checked)} />
          Skip loggers already on this version
        </label>
        <div className="ml-auto flex items-center gap-2">
          {confirming ? (
            <>
              <span className="text-xs font-medium text-amber-700">
                Flash {release?.version} to {targets.length} logger{targets.length === 1 ? "" : "s"}? They reboot when done.
                {targets.some((d) => !linkOf(d).online) && (
                  <span className="ml-1 text-red-600">
                    {targets.filter((d) => !linkOf(d).online).length} of them offline — they won&apos;t receive it.
                  </span>
                )}
              </span>
              <button type="button" className={btnGhost} onClick={() => setConfirming(false)}>
                Back
              </button>
              <button type="button" className={btnDanger} disabled={create.isPending} onClick={() => create.mutate()}>
                {create.isPending ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                Confirm update
              </button>
            </>
          ) : (
            <button
              type="button"
              className={btnPrimary}
              disabled={!release || targets.length === 0}
              onClick={() => setConfirming(true)}
            >
              <Play size={14} /> {targets.length ? `Update ${targets.length} logger${targets.length === 1 ? "" : "s"}` : "Start update"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Campaign detail
// ---------------------------------------------------------------------------

function JobEvents({ campaignId, jobId }) {
  const q = useQuery({
    queryKey: queryKeys.ota.events(campaignId, jobId),
    queryFn: () => fetchOtaJobEvents(campaignId, jobId),
    refetchInterval: 3000,
  });
  if (q.isLoading) return <LoadingBlock className="h-16" />;
  const rows = q.data ?? [];
  return (
    <ol className="scroll-thin max-h-56 space-y-1 overflow-y-auto font-mono text-[11px] text-slate-600">
      {rows.map((e, i) => (
        <li key={i} className="flex gap-3">
          <span className="shrink-0 text-slate-400">{formatDateTime(e.at)}</span>
          <span className="shrink-0 w-14 text-slate-500">{e.kind}</span>
          <span className="break-all">{e.message}</span>
        </li>
      ))}
      {!rows.length && <li>No events yet.</li>}
    </ol>
  );
}

function CampaignDetail({ id }) {
  const qc = useQueryClient();
  const [openJob, setOpenJob] = useState(null);
  const q = useQuery({
    queryKey: queryKeys.ota.campaign(id),
    queryFn: () => fetchOtaCampaign(id),
    refetchInterval: (query) => (query.state.data?.finished_at ? 15000 : 2000),
  });
  const act = useMutation({
    mutationFn: (action) => otaCampaignAction(id, action),
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.ota.all }),
    onError: (e) => showApiError(e, "Action failed"),
  });

  if (q.isLoading) return <LoadingBlock className="h-40" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={q.refetch} className="h-40" />;
  const c = q.data;
  const jobs = c.jobs ?? [];
  const n = (s) => c.counts?.[s] ?? 0;
  const done = n("success") + n("skipped");
  const bad = n("failed") + n("rollback");
  const overall = jobs.length ? jobs.reduce((s, j) => s + (j.state === "skipped" ? 100 : j.progress), 0) / jobs.length : 0;
  const live = !c.finished_at;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Chip cls={CAMPAIGN_STYLE[c.status]}>{c.status}</Chip>
        <span className="text-sm font-semibold text-slate-900">{c.release.version}</span>
        <span className="text-xs text-slate-500">
          {c.chunk_size / 1024} KB chunks · {c.max_parallel} at once · started {formatDateTime(c.created_at)} by {c.created_by}
        </span>
        <div className="ml-auto flex gap-2">
          {c.status === "running" && live && (
            <button type="button" className={btnGhost} onClick={() => act.mutate("pause")} disabled={act.isPending}>
              <Pause size={14} /> Pause
            </button>
          )}
          {c.status === "paused" && (
            <button type="button" className={btnGhost} onClick={() => act.mutate("resume")} disabled={act.isPending}>
              <Play size={14} /> Resume
            </button>
          )}
          {bad > 0 && c.status !== "cancelled" && (
            <button type="button" className={btnGhost} onClick={() => act.mutate("retry-failed")} disabled={act.isPending}>
              <RotateCcw size={14} /> Retry failed ({bad})
            </button>
          )}
          {(c.status === "running" || c.status === "paused") && live && (
            <button
              type="button"
              className={btnGhost}
              onClick={() => window.confirm("Cancel this update? Loggers already installing will finish.") && act.mutate("cancel")}
              disabled={act.isPending}
            >
              <Square size={14} /> Cancel
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-3 @2xl:grid-cols-4">
        {[
          { label: "Updated", value: done, icon: CheckCircle2, cls: "text-emerald-600" },
          { label: "In progress", value: [...ACTIVE].reduce((s, k) => s + n(k), 0) + n("queued"), icon: Loader2, cls: "text-blue-600" },
          { label: "Failed / rolled back", value: bad, icon: XCircle, cls: "text-red-600" },
          { label: "Cancelled", value: n("cancelled"), icon: CircleSlash, cls: "text-slate-500" },
        ].map((k) => (
          <div key={k.label} className="rounded-lg border border-(--border-solid) px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-slate-500">
              <k.icon size={12} className={k.cls} /> {k.label}
            </div>
            <div className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">
              {k.value}
              <span className="text-sm font-medium text-slate-400"> / {c.total}</span>
            </div>
          </div>
        ))}
      </div>
      <Bar value={overall} tone={bad ? "bg-amber-500" : "bg-emerald-500"} />

      <div className="scroll-thin overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-[11px] uppercase tracking-wider text-slate-500">
            <tr className="border-b border-(--border-solid)">
              <th className="py-2 pr-4 font-semibold">Logger</th>
              <th className="py-2 pr-4 font-semibold">State</th>
              <th className="w-[28%] py-2 pr-4 font-semibold">Progress</th>
              <th className="py-2 pr-4 font-semibold">Version</th>
              <th className="py-2 pr-4 font-semibold">Resends</th>
              <th className="py-2 font-semibold">Last activity</th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((j) => (
              <FragmentRow key={j.id} j={j} open={openJob === j.id} onToggle={() => setOpenJob(openJob === j.id ? null : j.id)} campaignId={c.id} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FragmentRow({ j, open, onToggle, campaignId }) {
  const tone =
    j.state === "success" ? "bg-emerald-500" : j.state === "failed" || j.state === "rollback" ? "bg-red-500" : "bg-blue-500";
  return (
    <>
      <tr className="cursor-pointer border-b border-(--border-solid) hover:bg-slate-50" onClick={onToggle}>
        <td className="py-2.5 pr-4">
          <div className="font-medium text-slate-900">{j.device_name && j.device_name !== "Unnamed" ? j.device_name : j.serial_number}</div>
          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
            {j.serial_number}
            <LinkBadge device={j} />
          </div>
        </td>
        <td className="py-2.5 pr-4">
          <StateChip state={j.state} />
          {j.error && <div className="mt-1 max-w-[260px] text-[11px] leading-snug text-red-600">{j.error}</div>}
        </td>
        <td className="py-2.5 pr-4">
          <Bar value={j.progress} tone={tone} />
          <div className="mt-1 text-[11px] tabular-nums text-slate-500">
            {j.total_chunks ? `${j.next_chunk} / ${j.total_chunks} chunks · ${j.progress}%` : "—"}
          </div>
        </td>
        <td className="py-2.5 pr-4 text-[12px] tabular-nums text-slate-700">
          {j.from_version || "?"} → {j.reported_version || (j.state === "success" ? "✓" : "…")}
          {j.state === "rollback" && <Undo2 size={12} className="ml-1 inline text-amber-600" />}
        </td>
        <td className="py-2.5 pr-4 tabular-nums text-slate-700">{j.resends}</td>
        <td className="py-2.5 text-[12px] text-slate-500">{j.last_activity_at ? formatDateTime(j.last_activity_at) : "—"}</td>
      </tr>
      {open && (
        <tr className="border-b border-(--border-solid) bg-slate-50/60">
          <td colSpan={6} className="px-3 py-3">
            <JobEvents campaignId={campaignId} jobId={j.id} />
          </td>
        </tr>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function FirmwarePage() {
  const { connected, lastMessageAt, openNav } = useShell();
  const meQuery = useQuery({ queryKey: queryKeys.me, queryFn: fetchMe, staleTime: 300000 });
  const isStaff = Boolean(meQuery.data?.data?.is_staff);
  const releasesQuery = useQuery({ queryKey: queryKeys.ota.releases, queryFn: fetchFirmwareReleases, enabled: isStaff });
  const campaignsQuery = useQuery({
    queryKey: queryKeys.ota.campaigns,
    queryFn: fetchOtaCampaigns,
    enabled: isStaff,
    refetchInterval: 5000,
  });
  const [releaseId, setReleaseId] = useState(null);
  const [selectedCampaign, setSelectedCampaign] = useState(null);
  const newRef = useRef(null);

  const releases = releasesQuery.data ?? [];
  const campaigns = campaignsQuery.data ?? [];
  const campaignId = selectedCampaign ?? campaigns[0]?.id ?? null;

  // Loggers in an unfinished campaign cannot join another one.
  const activeCampaignIds = campaigns.filter((c) => !c.finished_at).map((c) => c.id);
  const activeDetail = useQuery({
    queryKey: ["ota", "busy", activeCampaignIds.join(",")],
    queryFn: async () => Promise.all(activeCampaignIds.map((id) => fetchOtaCampaign(id))),
    enabled: isStaff && activeCampaignIds.length > 0,
    refetchInterval: 5000,
  });
  const busyDeviceIds = useMemo(() => {
    const ids = new Set();
    (activeDetail.data ?? []).forEach((c) =>
      (c.jobs ?? []).forEach((j) => (j.state === "queued" || ACTIVE.has(j.state)) && ids.add(j.device_id))
    );
    return ids;
  }, [activeDetail.data]);

  return (
    <>
      <Topbar section="Maintenance" title="Firmware updates" connected={connected} lastMessageAt={lastMessageAt} onMenuClick={openNav} />
      <PageBody>
        {meQuery.isLoading ? (
          <LoadingBlock />
        ) : !isStaff ? (
          <Card>
            <EmptyState icon={ShieldAlert} title="Staff only" hint="Firmware updates can only be managed by staff accounts." />
          </Card>
        ) : (
          <>
            <UploadRelease
              onUploaded={(id) => {
                setReleaseId(String(id));
                setTimeout(() => newRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 300);
              }}
            >
              {releasesQuery.isLoading ? (
                <LoadingBlock className="h-24" />
              ) : releasesQuery.isError ? (
                <ErrorState error={releasesQuery.error} onRetry={releasesQuery.refetch} className="h-24" />
              ) : (
                <ReleasesTable
                  releases={releases}
                  onUse={(id) => {
                    setReleaseId(String(id));
                    newRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                />
              )}
            </UploadRelease>

            <div ref={newRef}>
              <Card title="Start an update" subtitle="Pick the firmware, tick the loggers (or Select all), then start. Each logger downloads chunk by chunk and confirms every one.">
                <NewCampaign
                  releases={releases}
                  releaseId={releaseId}
                  setReleaseId={setReleaseId}
                  busyDeviceIds={busyDeviceIds}
                  onCreated={(id) => {
                    setSelectedCampaign(id);
                    campaignsQuery.refetch();
                  }}
                />
              </Card>
            </div>

            <Card
              title="Updates"
              subtitle="Live progress per logger — click a row for its event log"
              actions={
                campaigns.length > 1 && (
                  <select
                    className="rounded-lg border border-(--border-solid) bg-(--surface-solid) px-2 py-1.5 text-xs text-slate-700"
                    value={campaignId ?? ""}
                    onChange={(e) => setSelectedCampaign(Number(e.target.value))}
                  >
                    {campaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        #{c.id} {c.name || c.release.version} — {c.status}
                      </option>
                    ))}
                  </select>
                )
              }
            >
              {campaignsQuery.isLoading ? (
                <LoadingBlock className="h-32" />
              ) : campaignId ? (
                <CampaignDetail id={campaignId} />
              ) : (
                <EmptyState icon={UploadCloud} title="No updates yet" hint="Start one above." className="h-24" />
              )}
            </Card>
          </>
        )}
      </PageBody>
    </>
  );
}
