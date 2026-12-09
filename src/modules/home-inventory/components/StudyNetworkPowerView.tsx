import React, { useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Lock,
  Network,
  Server,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import type {
  NetworkDeviceRow,
  PowerLoadSummary,
} from '../engine';
import type { NetworkTopologyGraph } from '../topology';
import { sanitizeExternalUrl } from '../../../lib/sanitize';

interface StudyNetworkPowerViewProps {
  mode: 'network' | 'power';
  networkTable: NetworkDeviceRow[];
  topology: NetworkTopologyGraph;
  powerLoad: PowerLoadSummary;
  onSelectItem: (itemId: string) => void;
  onAddDevice: () => void;
}

export const StudyNetworkPowerView: React.FC<StudyNetworkPowerViewProps> = ({
  mode,
  networkTable,
  topology,
  powerLoad,
  onSelectItem,
  onAddDevice,
}) => {
  const [netSubView, setNetSubView] = useState<'table' | 'diagram'>('table');

  if (mode === 'power') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              UPS &amp; Power Strip Load Distribution
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Total estimated IT draw:{' '}
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                {powerLoad.totalEstimatedWatts} W
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onAddDevice}
            className="min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            + Add UPS / Device
          </button>
        </div>

        {powerLoad.sources.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center space-y-2">
            <Zap className="w-6 h-6 mx-auto text-slate-400" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              No UPS or Power Strips tracked yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Add a Study Room item with device type <strong>UPS</strong> or <strong>Power strip</strong> and set its rated capacity (Watts), then link devices to it to track total load.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {powerLoad.sources.map((entry) => {
              const barPct = Math.min(100, entry.loadPercent ?? 0);
              const barColor =
                entry.status === 'overload'
                  ? 'bg-red-600'
                  : entry.status === 'warn'
                    ? 'bg-amber-500'
                    : 'bg-emerald-600';
              const statusLabel =
                entry.status === 'overload'
                  ? 'Overload risk (>90%)'
                  : entry.status === 'warn'
                    ? 'High load (75–90%)'
                    : entry.status === 'ok'
                      ? 'Healthy headroom'
                      : 'Capacity not set';

              return (
                <div
                  key={entry.source.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <button
                        type="button"
                        onClick={() => onSelectItem(entry.source.id)}
                        className="text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-teal-700 dark:hover:text-teal-400 cursor-pointer text-left"
                      >
                        {entry.source.name}
                      </button>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {entry.deviceType} · {statusLabel}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {entry.totalLoadWatts} W
                        {entry.capacityWatts > 0 ? ` / ${entry.capacityWatts} W` : ''}
                      </div>
                      {entry.loadPercent !== null && (
                        <div
                          className={`text-xs ${
                            entry.status === 'overload'
                              ? 'text-red-600 dark:text-red-400 font-semibold'
                              : entry.status === 'warn'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {entry.loadPercent}% load ·{' '}
                          {entry.headroomWatts >= 0
                            ? `${entry.headroomWatts}W free`
                            : `${Math.abs(entry.headroomWatts)}W over`}
                        </div>
                      )}
                    </div>
                  </div>

                  {entry.capacityWatts > 0 && (
                    <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all ${barColor}`}
                        style={{ width: `${barPct}%` }}
                      />
                    </div>
                  )}

                  {entry.connectedDevices.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      No devices linked yet. Edit any IT device to assign it to this {entry.deviceType}.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {entry.connectedDevices.map((cd) => (
                        <div
                          key={cd.item.id}
                          className="py-1.5 flex items-center justify-between gap-2"
                        >
                          <button
                            type="button"
                            onClick={() => onSelectItem(cd.item.id)}
                            className="truncate text-slate-800 dark:text-slate-200 hover:text-teal-700 dark:hover:text-teal-400 cursor-pointer text-left"
                          >
                            {cd.item.name}
                            <span className="text-slate-400 ml-1.5">
                              {cd.item.itDetails?.deviceType}
                            </span>
                          </button>
                          <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                            {cd.estimatedWatts} W
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {powerLoad.unassignedPoweredDevices.length > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
            <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Unassigned / Wall-Outlet Devices ({powerLoad.unassignedPoweredDevices.length})
            </h4>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {powerLoad.unassignedPoweredDevices.map((d) => (
                <div key={d.item.id} className="py-1.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectItem(d.item.id)}
                    className="text-slate-800 dark:text-slate-200 hover:underline cursor-pointer"
                  >
                    {d.item.name}
                  </button>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {d.estimatedWatts} W
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  // NETWORK OVERVIEW (TABLE + DAGRE SVG DIAGRAM)
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setNetSubView('table')}
            className={`min-h-[34px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              netSubView === 'table'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Server className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Device Table ({networkTable.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setNetSubView('diagram')}
            className={`min-h-[34px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              netSubView === 'diagram'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Network className="w-3.5 h-3.5" aria-hidden="true" />
            <span>SVG Topology Diagram</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onAddDevice}
          className="min-h-[38px] px-3 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer"
        >
          + Add IT / Network Device
        </button>
      </div>

      {networkTable.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center space-y-2">
          <Network className="w-6 h-6 mx-auto text-slate-400" aria-hidden="true" />
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            No IT or network devices logged yet
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Add your router, switch, ONT, access points, laptops, or NAS in Study Room with IPs, MACs, and port mappings to auto-build the network table and SVG topology diagram.
          </p>
        </div>
      ) : netSubView === 'table' ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-3 font-medium">Device</th>
                <th className="py-2.5 px-3 font-medium">Type / Role</th>
                <th className="py-2.5 px-3 font-medium">LAN IP</th>
                <th className="py-2.5 px-3 font-medium">MAC</th>
                <th className="py-2.5 px-3 font-medium">Location</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Access</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {networkTable.map((row) => (
                <tr
                  key={row.itemId}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <td className="py-2.5 px-3">
                    <button
                      type="button"
                      onClick={() => onSelectItem(row.itemId)}
                      className="font-semibold text-slate-900 dark:text-slate-100 hover:text-teal-700 dark:hover:text-teal-400 cursor-pointer text-left"
                    >
                      {row.name}
                    </button>
                    {row.vlanOrSsid && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                        {row.vlanOrSsid}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                    <div>{row.deviceType}</div>
                    {row.role && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{row.role}</div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {row.ip || '—'}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-400">
                    {row.mac || '—'}
                  </td>
                  <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">{row.location}</td>
                  <td className="py-2.5 px-3">
                    <span
                      className={
                        row.status === 'Needs repair'
                          ? 'text-red-600 dark:text-red-400 font-medium'
                          : row.status === 'Replace soon'
                            ? 'text-amber-600 dark:text-amber-400 font-medium'
                            : 'text-slate-700 dark:text-slate-300'
                      }
                    >
                      {row.status}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      {row.hasSecureNote && (
                        <span title="Encrypted Secure Note attached">
                          <Lock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                        </span>
                      )}
                      {row.linkedNoteId && (
                        <span title="Linked to Notes Vault">
                          <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        </span>
                      )}
                      {sanitizeExternalUrl(row.managementUrl) && (
                        <a
                          href={sanitizeExternalUrl(row.managementUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${row.name} management URL`}
                          className="text-teal-700 dark:text-teal-400 hover:underline"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        /* Dagre-laid-out SVG Network Topology Diagram */
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Auto-drawn from device port maps via Dagre layout · Click any device node to open details.
            </span>
            <span className="font-mono tabular-nums">
              {topology.nodes.length} nodes · {topology.edges.length} links
            </span>
          </div>

          {topology.edges.length === 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Add port mappings on your Router, Switch, or Modem/ONT to draw physical connections between devices.
              </span>
            </div>
          )}

          <div className="w-full overflow-x-auto rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-2">
            <svg
              width={topology.width}
              height={topology.height}
              viewBox={`0 0 ${topology.width} ${topology.height}`}
              role="img"
              aria-label="Home network topology diagram"
              className="mx-auto block"
            >
              <defs>
                <marker
                  id="hi-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" className="fill-teal-600 dark:fill-teal-400" />
                </marker>
              </defs>

              {/* Edges */}
              {topology.edges.map((edge) => {
                if (edge.points.length < 2) return null;
                const d = edge.points
                  .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
                  .join(' ');
                const mid = edge.points[Math.floor(edge.points.length / 2)];
                return (
                  <g key={edge.id}>
                    <path
                      d={d}
                      fill="none"
                      strokeWidth={1.75}
                      markerEnd="url(#hi-arrow)"
                      className="stroke-teal-600/80 dark:stroke-teal-400/80"
                    />
                    {edge.portLabel && (
                      <g transform={`translate(${mid.x}, ${mid.y})`}>
                        <rect
                          x={-28}
                          y={-10}
                          width={56}
                          height={18}
                          rx={4}
                          className="fill-white dark:fill-slate-900 stroke-slate-300 dark:stroke-slate-700"
                          strokeWidth={1}
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          y={-1}
                          className="fill-teal-700 dark:fill-teal-300 font-mono text-[10px]"
                        >
                          {edge.portLabel.slice(0, 9)}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Nodes */}
              {topology.nodes.map((node) => (
                <g
                  key={node.id}
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={() => {
                    if (node.itemId) onSelectItem(node.itemId);
                  }}
                  className={node.itemId ? 'cursor-pointer' : ''}
                >
                  <rect
                    width={node.width}
                    height={node.height}
                    rx={8}
                    strokeWidth={1.5}
                    strokeDasharray={node.isExternal ? '4 3' : undefined}
                    className={
                      node.isExternal
                        ? 'fill-slate-50 dark:fill-slate-900 stroke-slate-400 dark:stroke-slate-600'
                        : 'fill-white dark:fill-slate-900 stroke-teal-600/70 dark:stroke-teal-400/70 hover:stroke-teal-500'
                    }
                  />
                  <text
                    x={12}
                    y={22}
                    className="fill-slate-900 dark:fill-slate-100 text-[12px] font-semibold"
                  >
                    {node.label.length > 21 ? `${node.label.slice(0, 20)}…` : node.label}
                  </text>
                  <text
                    x={12}
                    y={39}
                    className="fill-slate-500 dark:fill-slate-400 text-[10px]"
                  >
                    {node.sublabel.length > 25 ? `${node.sublabel.slice(0, 24)}…` : node.sublabel}
                  </text>
                  {node.ip && (
                    <text
                      x={12}
                      y={54}
                      className="fill-teal-700 dark:fill-teal-300 font-mono text-[10px]"
                    >
                      {node.ip}
                    </text>
                  )}
                </g>
              ))}
            </svg>
          </div>
        </div>
      )}
    </div>
  );
};
