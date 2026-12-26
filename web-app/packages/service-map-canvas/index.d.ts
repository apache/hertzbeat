/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { ComponentType, SVGProps } from 'react';

export type Point = { x: number; y: number };
export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
export type Transform = Point & { k: number };
export type CanvasNode = {
  id: string;
  kind: 'icon';
  position: Point;
  width: number;
  height: number;
  label: string;
  labelPosition: 'below';
  icon: string;
};
export type CanvasEdge = { id: string; source: string; target: string };
type Line = { start: Point; end: Point };
export const IconNode: ComponentType<{
  node: CanvasNode;
  displayLabel: string;
  defaultFill: string;
  rectProps?: SVGProps<SVGRectElement>;
}>;
export const EdgeLines: ComponentType<{
  pts: Line;
  bidirectional: boolean;
  nsPrefix: string;
  fwdStyle: { stroke: string; strokeWidth: number };
}>;
export function edgeEndpoints(edge: CanvasEdge, nodes: Map<string, CanvasNode>): Line | null;
export function clipLineToNodes(line: Line, source: CanvasNode, target: CanvasNode): Line;
export function layoutGraph(nodes: CanvasNode[], edges: CanvasEdge[]): CanvasNode[];
export function useZoom(options: { interactionMode: 'view' }): {
  svgRef: (node: SVGSVGElement | null) => void;
  containerRef: (node: HTMLElement | null) => void;
  transform: Transform;
  scale: number;
  isPanning: boolean;
  fitView: (bounds: Bounds, width: number, height: number) => void;
  restoreView: (view: Transform) => void;
  zoomIn: () => void;
  zoomOut: () => void;
};
