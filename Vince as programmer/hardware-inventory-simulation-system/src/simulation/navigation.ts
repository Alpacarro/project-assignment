import type { WorkspaceScale } from "@/models/WorkspaceScale";
import type { WorkspacePoint } from "@/models/Wall";
import type { WorkspaceWalkPath } from "@/models/WalkPath";
import type { WorkspaceWall } from "@/models/Wall";
import { distancePx } from "@/utils/scale";

interface GraphNode {
  id: string;
  point: WorkspacePoint;
}

function pointKey(point: WorkspacePoint): string {
  return `${Math.round(point.x)}:${Math.round(point.y)}`;
}

function nearestPoint(point: WorkspacePoint, candidates: WorkspacePoint[]): WorkspacePoint | null {
  if (candidates.length === 0) {
    return null;
  }

  let nearest = candidates[0];
  let bestDistance = distancePx(point, nearest);

  for (const candidate of candidates.slice(1)) {
    const distance = distancePx(point, candidate);
    if (distance < bestDistance) {
      bestDistance = distance;
      nearest = candidate;
    }
  }

  return nearest;
}

function orientation(a: WorkspacePoint, b: WorkspacePoint, c: WorkspacePoint): number {
  return (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y);
}

function onSegment(a: WorkspacePoint, b: WorkspacePoint, point: WorkspacePoint): boolean {
  return (
    point.x >= Math.min(a.x, b.x) &&
    point.x <= Math.max(a.x, b.x) &&
    point.y >= Math.min(a.y, b.y) &&
    point.y <= Math.max(a.y, b.y)
  );
}

function segmentsIntersect(firstStart: WorkspacePoint, firstEnd: WorkspacePoint, secondStart: WorkspacePoint, secondEnd: WorkspacePoint): boolean {
  const first = orientation(firstStart, firstEnd, secondStart);
  const second = orientation(firstStart, firstEnd, secondEnd);
  const third = orientation(secondStart, secondEnd, firstStart);
  const fourth = orientation(secondStart, secondEnd, firstEnd);
  const epsilon = 0.001;

  if (Math.abs(first) < epsilon && onSegment(firstStart, firstEnd, secondStart)) return true;
  if (Math.abs(second) < epsilon && onSegment(firstStart, firstEnd, secondEnd)) return true;
  if (Math.abs(third) < epsilon && onSegment(secondStart, secondEnd, firstStart)) return true;
  if (Math.abs(fourth) < epsilon && onSegment(secondStart, secondEnd, firstEnd)) return true;

  return (first > 0) !== (second > 0) && (third > 0) !== (fourth > 0);
}

const WALL_CLEARANCE_MM = 350;

function wallClear(from: WorkspacePoint, to: WorkspacePoint, walls: WorkspaceWall[]): boolean {
  return walls.every((wall) => !segmentsIntersect(from, to, wall.startPoint, wall.endPoint));
}

/** Corner stand-off points that a walker can legally round each wall end by. */
function wallCornerCandidates(walls: WorkspaceWall[]): WorkspacePoint[] {
  const candidates: WorkspacePoint[] = [];

  for (const wall of walls) {
    const dx = wall.endPoint.x - wall.startPoint.x;
    const dy = wall.endPoint.y - wall.startPoint.y;
    const length = Math.max(Math.sqrt(dx * dx + dy * dy), 1);
    const tangent = { x: dx / length, y: dy / length };
    const normal = { x: -tangent.y, y: tangent.x };
    const clearance = WALL_CLEARANCE_MM + wall.thicknessMm / 2;

    for (const [point, direction] of [
      [wall.startPoint, -1],
      [wall.endPoint, 1]
    ] as const) {
      for (const normalDirection of [-1, 1]) {
        candidates.push({
          x: point.x + tangent.x * clearance * direction + normal.x * clearance * normalDirection,
          y: point.y + tangent.y * clearance * direction + normal.y * clearance * normalDirection
        });
      }
    }
  }

  return candidates;
}

/** Shortest wall-free path via a visibility graph over wall corner stand-off points. */
function routeAroundWalls(start: WorkspacePoint, target: WorkspacePoint, walls: WorkspaceWall[]): WorkspacePoint[] {
  if (walls.length === 0 || wallClear(start, target, walls)) {
    return [start, target];
  }

  const nodes = [start, ...wallCornerCandidates(walls), target];
  const targetIndex = nodes.length - 1;
  const neighbors: number[][] = nodes.map(() => []);

  for (let first = 0; first < nodes.length; first += 1) {
    for (let second = first + 1; second < nodes.length; second += 1) {
      if (wallClear(nodes[first], nodes[second], walls)) {
        neighbors[first].push(second);
        neighbors[second].push(first);
      }
    }
  }

  const distances = nodes.map(() => Number.POSITIVE_INFINITY);
  const previous = nodes.map<number | null>(() => null);
  const visited = nodes.map(() => false);
  distances[0] = 0;

  for (;;) {
    let current = -1;
    for (let index = 0; index < nodes.length; index += 1) {
      if (!visited[index] && (current === -1 || distances[index] < distances[current])) {
        current = index;
      }
    }

    if (current === -1 || distances[current] === Number.POSITIVE_INFINITY || current === targetIndex) {
      break;
    }

    visited[current] = true;
    for (const neighbor of neighbors[current]) {
      const candidate = distances[current] + distancePx(nodes[current], nodes[neighbor]);
      if (candidate < distances[neighbor]) {
        distances[neighbor] = candidate;
        previous[neighbor] = current;
      }
    }
  }

  if (distances[targetIndex] === Number.POSITIVE_INFINITY) {
    return [start, target];
  }

  const path: WorkspacePoint[] = [];
  let cursor: number | null = targetIndex;
  while (cursor !== null) {
    path.unshift(nodes[cursor]);
    cursor = previous[cursor];
  }

  return path;
}

/** Final guarantee: no leg of the returned route may cross a wall. */
function enforceWallClearance(route: WorkspacePoint[], walls: WorkspaceWall[]): WorkspacePoint[] {
  if (walls.length === 0 || route.length < 2) {
    return route;
  }

  const safe: WorkspacePoint[] = [route[0]];
  for (let index = 1; index < route.length; index += 1) {
    const from = safe[safe.length - 1];
    const to = route[index];
    if (wallClear(from, to, walls)) {
      safe.push(to);
      continue;
    }

    safe.push(...routeAroundWalls(from, to, walls).slice(1));
  }

  return safe;
}

export function calculateWalkRoute(
  walkPaths: WorkspaceWalkPath[],
  start: WorkspacePoint,
  target: WorkspacePoint,
  scale: WorkspaceScale,
  walls: WorkspaceWall[] = []
): WorkspacePoint[] {
  void scale;
  const segments = walkPaths.filter((path) => path.points.length >= 2).map((path) => ({
    from: path.points[0],
    to: path.points[path.points.length - 1]
  }));

  if (segments.length === 0) {
    return routeAroundWalls(start, target, walls);
  }

  const allPoints = segments.flatMap((segment) => [segment.from, segment.to]);
  const snapToleranceMm = 350;

  const nodesById = new Map<string, GraphNode>();
  const adjacency = new Map<string, Array<{ to: string; weight: number }>>();

  function registerPoint(point: WorkspacePoint): string {
    const existingNode = Array.from(nodesById.values()).find((node) => distancePx(node.point, point) <= snapToleranceMm);
    if (existingNode) {
      return existingNode.id;
    }

    const id = pointKey(point) + `:${nodesById.size}`;
    nodesById.set(id, { id, point });
    adjacency.set(id, []);
    return id;
  }

  for (const segment of segments) {
    const fromId = registerPoint(segment.from);
    const toId = registerPoint(segment.to);
    const weight = distancePx(segment.from, segment.to);
    adjacency.get(fromId)?.push({ to: toId, weight });
    adjacency.get(toId)?.push({ to: fromId, weight });
  }

  const startSnap = nearestPoint(start, Array.from(nodesById.values()).map((node) => node.point));
  const targetSnap = nearestPoint(target, Array.from(nodesById.values()).map((node) => node.point));
  if (!startSnap || !targetSnap) {
    return [];
  }

  const startId = Array.from(nodesById.values()).find((node) => node.point === startSnap)?.id;
  const targetId = Array.from(nodesById.values()).find((node) => node.point === targetSnap)?.id;
  if (!startId || !targetId) {
    return [];
  }

  const distances = new Map<string, number>();
  const previous = new Map<string, string | null>();
  const unvisited = new Set<string>(nodesById.keys());

  for (const id of unvisited) {
    distances.set(id, Number.POSITIVE_INFINITY);
    previous.set(id, null);
  }
  distances.set(startId, 0);

  while (unvisited.size > 0) {
    const current = Array.from(unvisited).reduce((best, id) => {
      if (!best) {
        return id;
      }
      return (distances.get(id) ?? Number.POSITIVE_INFINITY) < (distances.get(best) ?? Number.POSITIVE_INFINITY)
        ? id
        : best;
    }, "");

    if (!current || current === targetId) {
      break;
    }

    unvisited.delete(current);
    const currentDistance = distances.get(current) ?? Number.POSITIVE_INFINITY;

    for (const neighbor of adjacency.get(current) ?? []) {
      if (!unvisited.has(neighbor.to)) {
        continue;
      }

      const candidate = currentDistance + neighbor.weight;
      if (candidate < (distances.get(neighbor.to) ?? Number.POSITIVE_INFINITY)) {
        distances.set(neighbor.to, candidate);
        previous.set(neighbor.to, current);
      }
    }
  }

  const routeNodeIds: string[] = [];
  let cursor: string | null = targetId;
  while (cursor) {
    routeNodeIds.unshift(cursor);
    cursor = previous.get(cursor) ?? null;
  }

  if (routeNodeIds.length === 0 || routeNodeIds[0] !== startId) {
    return routeAroundWalls(start, target, walls);
  }

  const routePoints = routeNodeIds.map((id) => nodesById.get(id)?.point).filter((point): point is WorkspacePoint => Boolean(point));
  return enforceWallClearance([start, ...routePoints, target], walls);
}

export function interpolateRoutePoints(route: WorkspacePoint[], stepsPerSegment = 16): WorkspacePoint[] {
  if (route.length < 2) {
    return route;
  }

  const animated: WorkspacePoint[] = [route[0]];
  for (let index = 1; index < route.length; index += 1) {
    const previous = route[index - 1];
    const next = route[index];
    for (let step = 1; step <= stepsPerSegment; step += 1) {
      const ratio = step / stepsPerSegment;
      animated.push({
        x: previous.x + (next.x - previous.x) * ratio,
        y: previous.y + (next.y - previous.y) * ratio
      });
    }
  }

  return animated;
}
