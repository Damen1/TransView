import { memo, useMemo } from 'react';
import {
  BaseEdge,
  Position,
  getSmoothStepPath,
  type EdgeProps,
} from '@xyflow/react';
import { useTopologyContext } from '../context/TopologyContext';
import { computeLinkHealth, type LinkEdge } from '../types/topology';

export const TransmissionEdge = memo(function TransmissionEdge({
  id,
  source,
  target,
  sourceHandleId,
  targetHandleId,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
}: EdgeProps<LinkEdge>) {
  const {
    nodes,
    hoveredEdgeId,
    animateUpLinks,
    statusFilter,
    matchingEdgeIds,
    edgeLanes,
    onSelectEdge,
    onHoverEdge,
  } = useTopologyContext();

  const isHovered = hoveredEdgeId === id;
  const isDimmed = statusFilter !== 'all' && !matchingEdgeIds.has(id);
  const lane = edgeLanes.get(id) ?? { offset: 24, centerYShift: 0, centerXShift: 0 };

  const health = useMemo(() => {
    const srcNode = nodes.find((n) => n.id === source);
    const tgtNode = nodes.find((n) => n.id === target);
    const sPort = srcNode?.data.ports.find((p) => p.id === sourceHandleId);
    const tPort = tgtNode?.data.ports.find((p) => p.id === targetHandleId);
    return computeLinkHealth(sPort, tPort);
  }, [nodes, source, target, sourceHandleId, targetHandleId]);

  // 为平行连线分配独立不重叠的水平/垂直转弯中轴，避免多线叠成一条
  const isVerticalFlow =
    (sourcePosition === Position.Top || sourcePosition === Position.Bottom) &&
    (targetPosition === Position.Top || targetPosition === Position.Bottom);

  const isHorizontalFlow =
    (sourcePosition === Position.Left || sourcePosition === Position.Right) &&
    (targetPosition === Position.Left || targetPosition === Position.Right);

  const midY = (sourceY + targetY) / 2 + lane.centerYShift;
  const midX = (sourceX + targetX) / 2 + lane.centerXShift;

  const [edgePath] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 9,
    offset: lane.offset,
    centerY: isVerticalFlow ? midY : undefined,
    centerX: isHorizontalFlow ? midX : undefined,
  });

  const isUp = health.status === 'up';
  const isDashed = health.status === 'unknown' || health.status === 'admin_down';

  const strokeWidth = selected ? 3.2 : isHovered ? 2.6 : 1.9;

  return (
    <g
      onMouseEnter={() => onHoverEdge(id)}
      onMouseLeave={() => onHoverEdge(null)}
      onClick={() => onSelectEdge(id)}
      className="cursor-pointer transition-opacity duration-200"
      style={{ opacity: isDimmed ? 0.12 : 1 }}
    >
      {/* 选中外描边底衬 */}
      {selected && (
        <path
          d={edgePath}
          fill="none"
          stroke="#18181b"
          strokeOpacity={0.2}
          strokeWidth={strokeWidth + 4}
          strokeLinecap="round"
        />
      )}

      {/* 宽透明点击热区，无文字标签也极易点击 */}
      <path d={edgePath} fill="none" stroke="transparent" strokeWidth={18} />

      {/* 链路主线 */}
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: health.color,
          strokeWidth,
          strokeDasharray: isDashed ? '5 4' : undefined,
        }}
      />

      {/* UP 状态细腻光脉冲 */}
      {isUp && animateUpLinks && (
        <path
          d={edgePath}
          fill="none"
          stroke="#bbf7d0"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeOpacity={0.85}
          className="link-flow-animated pointer-events-none"
        />
      )}
    </g>
  );
});
