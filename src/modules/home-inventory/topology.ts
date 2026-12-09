import dagre from 'dagre';
import { NETWORK_DEVICE_TYPES, type HomeItem } from './types';

export interface TopologyNode {
  id: string;
  itemId?: string;
  label: string;
  sublabel: string;
  ip?: string;
  deviceType: string;
  status: string;
  isExternal: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TopologyEdge {
  id: string;
  source: string;
  target: string;
  portLabel: string;
  notes?: string;
  points: Array<{ x: number; y: number }>;
}

export interface NetworkTopologyGraph {
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  width: number;
  height: number;
}

const NODE_WIDTH = 176;
const NODE_HEIGHT = 64;

/**
 * Generates a deterministic top-to-bottom SVG network diagram layout using `dagre`
 * from Study Room / Network & IT items and their declared `portMap` connections.
 * Kept in its own module so `dagre` is code-split exclusively into the Home Inventory chunk.
 */
export function buildNetworkTopologyGraph(items: HomeItem[]): NetworkTopologyGraph {
  const active = items.filter(
    (i) => !i.archived && (Boolean(i.itDetails) || i.category === 'Network and IT'),
  );
  if (active.length === 0) {
    return { nodes: [], edges: [], width: 0, height: 0 };
  }

  const itemById = new Map(active.map((i) => [i.id, i]));
  const itemByNameLower = new Map(active.map((i) => [i.name.trim().toLowerCase(), i]));

  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: 'TB', nodesep: 44, ranksep: 64, marginx: 28, marginy: 28 });
  g.setDefaultEdgeLabel(() => ({}));

  const nodeMeta = new Map<
    string,
    Omit<TopologyNode, 'x' | 'y' | 'width' | 'height'>
  >();

  const participatingIds = new Set<string>();
  const rawEdges: Array<{
    id: string;
    source: string;
    target: string;
    portLabel: string;
    notes?: string;
  }> = [];

  for (const item of active) {
    const dt = item.itDetails?.deviceType ?? 'Other';
    if (NETWORK_DEVICE_TYPES.includes(dt) || item.itDetails?.network?.lanIp) {
      participatingIds.add(item.id);
    }

    const ports = item.itDetails?.network?.portMap ?? [];
    for (const pm of ports) {
      participatingIds.add(item.id);
      let targetNodeId: string;
      const linkedItem =
        (pm.targetItemId ? itemById.get(pm.targetItemId) : undefined) ??
        itemByNameLower.get(pm.targetLabel.trim().toLowerCase());

      if (linkedItem) {
        participatingIds.add(linkedItem.id);
        targetNodeId = linkedItem.id;
      } else {
        targetNodeId = `ext-${pm.targetLabel.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        if (!nodeMeta.has(targetNodeId)) {
          nodeMeta.set(targetNodeId, {
            id: targetNodeId,
            label: pm.targetLabel.trim(),
            sublabel: 'Connected endpoint',
            deviceType: 'Endpoint',
            status: 'In use',
            isExternal: true,
          });
        }
      }

      rawEdges.push({
        id: `${item.id}->${targetNodeId}:${pm.id}`,
        source: item.id,
        target: targetNodeId,
        portLabel: pm.port,
        notes: pm.notes,
      });
    }
  }

  if (participatingIds.size === 0) {
    for (const item of active) participatingIds.add(item.id);
  }

  for (const id of participatingIds) {
    const item = itemById.get(id);
    if (!item) continue;
    const dt = item.itDetails?.deviceType ?? 'Other';
    const ip = item.itDetails?.network?.lanIp;
    nodeMeta.set(item.id, {
      id: item.id,
      itemId: item.id,
      label: item.name,
      sublabel: item.itDetails?.network?.role || dt,
      ip,
      deviceType: dt,
      status: item.status,
      isExternal: false,
    });
  }

  for (const [id] of nodeMeta) {
    g.setNode(id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const edge of rawEdges) {
    if (nodeMeta.has(edge.source) && nodeMeta.has(edge.target)) {
      g.setEdge(edge.source, edge.target, { portLabel: edge.portLabel }, edge.id);
    }
  }

  dagre.layout(g);

  const nodes: TopologyNode[] = [];
  let maxX = 0;
  let maxY = 0;

  for (const [id, meta] of nodeMeta) {
    const pos = g.node(id);
    if (!pos) continue;
    const x = Math.round(pos.x - NODE_WIDTH / 2);
    const y = Math.round(pos.y - NODE_HEIGHT / 2);
    maxX = Math.max(maxX, x + NODE_WIDTH + 28);
    maxY = Math.max(maxY, y + NODE_HEIGHT + 28);
    nodes.push({
      ...meta,
      x,
      y,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
    });
  }

  const edges: TopologyEdge[] = [];
  for (const edge of rawEdges) {
    const laid = g.edge({ v: edge.source, w: edge.target, name: edge.id });
    if (!laid || !Array.isArray(laid.points)) continue;
    edges.push({
      ...edge,
      points: laid.points.map((p: { x: number; y: number }) => ({
        x: Math.round(p.x),
        y: Math.round(p.y),
      })),
    });
  }

  return {
    nodes,
    edges,
    width: Math.max(420, maxX),
    height: Math.max(220, maxY),
  };
}
