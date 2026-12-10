export type HomelabNodeRole =
  | 'proxmox_host'
  | 'nas'
  | 'router'
  | 'docker_host'
  | 'k8s_worker'
  | 'ups'
  | 'switch';

export type HomelabNodeStatus = 'online' | 'degraded' | 'maintenance' | 'offline';

export interface HomelabUptimeSample {
  timestamp: string;
  ok: boolean;
  latencyMs?: number;
  source: 'heartbeat' | 'http_check' | 'manual';
  statusCode?: number;
}

export interface HomelabIncident {
  id: string;
  openedAt: string;
  resolvedAt?: string | null;
  kind: 'heartbeat_missed' | 'http_down' | 'high_load' | 'manual';
  summary: string;
  notes?: string;
}

export interface HomelabServiceItem {
  name: string;
  port?: number;
  status: 'up' | 'degraded' | 'down';
}

export interface HomelabNodeMeta {
  vlan?: string;
  notes?: string;
  heartbeatIntervalMin?: number;
  uptimePct30d?: number | null;
  uptimeSamples?: HomelabUptimeSample[];
  incidents?: HomelabIncident[];
}

export interface HomelabNodeRecord {
  id: string;
  nodeName: string;
  nodeRole: HomelabNodeRole;
  ipAddress: string;
  cpuUsagePct: number;
  ramUsedGb: number;
  ramTotalGb: number;
  storageUsedTb: number;
  storageTotalTb: number;
  powerWatts: number;
  electricityRateInr: number;
  uptimeHours: number;
  status: HomelabNodeStatus;
  services: HomelabServiceItem[];
  lastHeartbeatAt: string | null;
  publicCheckUrl: string | null;
  hasIngestToken?: boolean;
  meta: HomelabNodeMeta;
  tags: string[];
}

export function computeMonthlyPowerCostInr(powerWatts: number, rateInrPerKwh = 8.5): number {
  const watts = Math.max(0, Number(powerWatts) || 0);
  const rate = Math.max(0, Number(rateInrPerKwh) || 0);
  return Math.round(((watts / 1000) * 24 * 30 * rate) * 100) / 100;
}

export function computeRollingUptimePct(
  samples: HomelabUptimeSample[] | undefined,
  windowDays = 30,
  nowMs: number = Date.now(),
): number | null {
  if (!samples || samples.length === 0) return null;
  const cutoff = nowMs - windowDays * 24 * 3600 * 1000;
  const recent = samples.filter((s) => {
    const ts = new Date(s.timestamp).getTime();
    return Number.isFinite(ts) && ts >= cutoff;
  });
  const pool = recent.length > 0 ? recent : samples;
  const okCount = pool.filter((s) => s.ok).length;
  return Number(((okCount / pool.length) * 100).toFixed(2));
}

export function evaluateHeartbeatFreshness(
  lastHeartbeatAt: string | null | undefined,
  intervalMinutes = 15,
  nowMs: number = Date.now(),
): { stale: boolean; minutesAgo: number | null; label: string } {
  if (!lastHeartbeatAt) {
    return { stale: false, minutesAgo: null, label: 'No push heartbeat yet' };
  }
  const ts = new Date(lastHeartbeatAt).getTime();
  if (!Number.isFinite(ts)) {
    return { stale: false, minutesAgo: null, label: 'Unknown' };
  }
  const minutesAgo = Math.max(0, Math.floor((nowMs - ts) / 60_000));
  const stale = minutesAgo > Math.max(5, intervalMinutes);
  const label =
    minutesAgo < 1
      ? 'Just now'
      : minutesAgo < 60
        ? `${minutesAgo}m ago`
        : `${Math.floor(minutesAgo / 60)}h ${minutesAgo % 60}m ago`;
  return { stale, minutesAgo, label };
}

export function applyCheckSampleToMeta(
  prevMeta: HomelabNodeMeta | undefined,
  sample: HomelabUptimeSample,
  incidentTrigger?: { kind: HomelabIncident['kind']; summary: string },
  nowMs: number = Date.now(),
): HomelabNodeMeta {
  const base: HomelabNodeMeta = { ...(prevMeta || {}) };
  const prevSamples = Array.isArray(base.uptimeSamples) ? base.uptimeSamples : [];
  const nextSamples = [...prevSamples.slice(-89), sample];
  const prevIncidents = Array.isArray(base.incidents) ? [...base.incidents] : [];

  if (sample.ok) {
    // Auto-resolve open automated incidents
    for (let i = 0; i < prevIncidents.length; i++) {
      const inc = prevIncidents[i];
      if (!inc.resolvedAt && (inc.kind === 'heartbeat_missed' || inc.kind === 'http_down')) {
        prevIncidents[i] = { ...inc, resolvedAt: sample.timestamp };
      }
    }
  } else if (incidentTrigger) {
    const alreadyOpen = prevIncidents.some(
      (inc) => !inc.resolvedAt && inc.kind === incidentTrigger.kind,
    );
    if (!alreadyOpen) {
      const randId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID().slice(0, 8)
          : String(prevIncidents.length + 1);
      prevIncidents.unshift({
        id: `inc_${nowMs}_${randId}`,
        openedAt: sample.timestamp,
        resolvedAt: null,
        kind: incidentTrigger.kind,
        summary: incidentTrigger.summary,
      });
    }
  }

  return {
    ...base,
    uptimeSamples: nextSamples,
    uptimePct30d: computeRollingUptimePct(nextSamples, 30, nowMs),
    incidents: prevIncidents.slice(0, 50),
  };
}

export function generateHomelabBashAgent(params: {
  endpointUrl: string;
  nodeName: string;
  tokenPlaceholder?: string;
}): string {
  const token = params.tokenPlaceholder || 'YOUR_DEVICE_TOKEN_HERE';
  const safeNode = params.nodeName.replace(/"/g, '');
  return `#!/usr/bin/env bash
# Personal-Record Homelab Push Heartbeat Agent (Bash)
# Cron example (every 5 minutes):
#   */5 * * * * DEVICE_TOKEN="${token}" /usr/local/bin/homelab-heartbeat.sh >/dev/null 2>&1

set -euo pipefail

ENDPOINT="${params.endpointUrl}"
TOKEN="\${DEVICE_TOKEN:-${token}}"
NODE_NAME="${safeNode}"

CPU_PCT=$(awk '/^cpu / {usage=($2+$4)*100/($2+$4+$5); printf "%.1f", usage}' /proc/stat 2>/dev/null || echo "0")
RAM_USED_GB=$(free -m 2>/dev/null | awk '/Mem:/ {printf "%.2f", $3/1024}' || echo "0")
RAM_TOTAL_GB=$(free -m 2>/dev/null | awk '/Mem:/ {printf "%.2f", $2/1024}' || echo "0")
STORAGE_USED_TB=$(df -BG / 2>/dev/null | awk 'NR==2 {gsub("G","",$3); printf "%.3f", $3/1024}' || echo "0")
STORAGE_TOTAL_TB=$(df -BG / 2>/dev/null | awk 'NR==2 {gsub("G","",$2); printf "%.3f", $2/1024}' || echo "0")
UPTIME_HRS=$(awk '{printf "%.1f", $1/3600}' /proc/uptime 2>/dev/null || echo "0")

PAYLOAD=$(cat <<EOF
{
  "node_name": "\${NODE_NAME}",
  "cpu_usage_pct": \${CPU_PCT},
  "ram_used_gb": \${RAM_USED_GB},
  "ram_total_gb": \${RAM_TOTAL_GB},
  "storage_used_tb": \${STORAGE_USED_TB},
  "storage_total_tb": \${STORAGE_TOTAL_TB},
  "uptime_hours": \${UPTIME_HRS},
  "status": "online"
}
EOF
)

curl -fsS --max-time 10 -X POST "\${ENDPOINT}" \\
  -H "Authorization: Bearer \${TOKEN}" \\
  -H "Content-Type: application/json" \\
  -d "\${PAYLOAD}"
`;
}

export function generateHomelabPythonAgent(params: {
  endpointUrl: string;
  nodeName: string;
  tokenPlaceholder?: string;
}): string {
  const token = params.tokenPlaceholder || 'YOUR_DEVICE_TOKEN_HERE';
  const safeNode = params.nodeName.replace(/"/g, '');
  return `#!/usr/bin/env python3
"""Personal-Record Homelab Push Heartbeat Agent (Python 3 stdlib — zero dependencies)
Cron example (every 5 minutes):
  */5 * * * * DEVICE_TOKEN="${token}" /usr/bin/python3 /usr/local/bin/homelab-heartbeat.py
"""
import json
import os
import shutil
import urllib.request

ENDPOINT = "${params.endpointUrl}"
TOKEN = os.environ.get("DEVICE_TOKEN", "${token}")
NODE_NAME = "${safeNode}"


def read_cpu_pct() -> float:
    try:
        load1, _, _ = os.getloadavg()
        cpus = os.cpu_count() or 1
        return round(min(100.0, (load1 / cpus) * 100.0), 1)
    except OSError:
        return 0.0


def read_memory_gb():
    try:
        meminfo = {}
        with open("/proc/meminfo", "r", encoding="utf-8") as fh:
            for line in fh:
                key, val = line.split(":", 1)
                meminfo[key] = int(val.strip().split()[0])
        total_gb = meminfo.get("MemTotal", 0) / (1024 * 1024)
        avail_gb = meminfo.get("MemAvailable", 0) / (1024 * 1024)
        return round(max(0.0, total_gb - avail_gb), 2), round(total_gb, 2)
    except OSError:
        return 0.0, 0.0


def read_uptime_hours() -> float:
    try:
        with open("/proc/uptime", "r", encoding="utf-8") as fh:
            return round(float(fh.read().split()[0]) / 3600.0, 1)
    except OSError:
        return 0.0


def main() -> None:
    ram_used, ram_total = read_memory_gb()
    usage = shutil.disk_usage("/")
    payload = {
        "node_name": NODE_NAME,
        "cpu_usage_pct": read_cpu_pct(),
        "ram_used_gb": ram_used,
        "ram_total_gb": ram_total,
        "storage_used_tb": round(usage.used / (1024 ** 4), 3),
        "storage_total_tb": round(usage.total / (1024 ** 4), 3),
        "uptime_hours": read_uptime_hours(),
        "status": "online",
    }
    req = urllib.request.Request(
        ENDPOINT,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {TOKEN}",
            "Content-Type": "application/json",
            "User-Agent": "Personal-Record-Homelab-Agent/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        print(f"Heartbeat accepted: HTTP {resp.status}")


if __name__ == "__main__":
    main()
`;
}
