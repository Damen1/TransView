import { createContext, useContext } from 'react';
import type { DeviceNode, LinkEdge } from '../types/topology';
import type { EdgeLaneInfo } from '../utils/autoLayout';

export type StatusFilterValue = 'all' | 'up' | 'down' | 'unknown';

export interface PortConnectionInfo {
  edgeId: string;
  peerDeviceId: string;
  peerDeviceName: string;
  peerPortId: string;
  peerPortName: string;
}

export interface TopologyContextValue {
  nodes: DeviceNode[];
  edges: LinkEdge[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  selectedPortId: string | null;
  hoveredEdgeId: string | null;
  animateUpLinks: boolean;
  statusFilter: StatusFilterValue;
  matchingNodeIds: Set<string>;
  matchingEdgeIds: Set<string>;
  edgeLanes: Map<string, EdgeLaneInfo>;
  /** key = `${deviceId}::${portId}` */
  portConnections: Map<string, PortConnectionInfo>;
  onSelectPort: (deviceId: string, portId: string) => void;
  onConfigureDevice: (deviceId: string) => void;
  onOpenTerminal: (deviceId: string) => void;
  onSelectEdge: (edgeId: string) => void;
  onHoverEdge: (edgeId: string | null) => void;
}

export const TopologyContext = createContext<TopologyContextValue | null>(null);

export function useTopologyContext(): TopologyContextValue {
  const ctx = useContext(TopologyContext);
  if (!ctx) {
    throw new Error('useTopologyContext must be used inside TopologyContext.Provider');
  }
  return ctx;
}
