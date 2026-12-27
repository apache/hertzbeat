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

import { EdgeLines } from '@hertzbeat/service-map-canvas';
import type { Point } from '@hertzbeat/service-map-canvas';
import type { callShape } from './map-call-shape';
import { callErrorBaselineOffset, callErrorFontSize } from './map-call-labels';
import styles from './perses-service-map.module.css';

type CallPathProps = {
  shape: ReturnType<typeof callShape>;
  ink: string;
  prefix: string;
  error: boolean;
  badge: string | undefined;
  scale: number;
  bundle: boolean;
  locator: Point & { origin?: Point };
};

export function MapCallPath({ shape, ink, prefix, error, badge, scale, bundle, locator }: CallPathProps) {
  const { d, tail, end, label } = shape;
  const fullPath = `${d} L${end.x},${end.y}`;
  // Perses sizes its directional marker relative to the terminal segment's stroke.
  const arrowStroke = Math.min(5, Math.max(2.6, 2.8 / scale));
  return (
    <>
      <path
        d={fullPath}
        pointerEvents="stroke"
        stroke="transparent"
        strokeWidth={14}
        fill="none"
        vectorEffect="non-scaling-stroke"
      />
      <g pointerEvents="none">
        <path
          d={fullPath}
          className={styles.edgeFeedback}
          stroke="none"
          fill="none"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={d}
          stroke={ink}
          fill="none"
          strokeWidth={error ? 2.1 : 1.4}
          strokeDasharray={bundle ? '4 3' : undefined}
        />
        <EdgeLines
          pts={{ start: tail, end }}
          bidirectional={false}
          nsPrefix={prefix}
          fwdStyle={{ stroke: ink, strokeWidth: arrowStroke }}
        />
        {locator.origin && <CallControlLeader from={locator.origin} to={locator} ink={ink} />}
        {badge && (
          <CallErrorLabel label={label} ink={ink} scale={scale}>
            {badge}
          </CallErrorLabel>
        )}
      </g>
    </>
  );
}

function CallControlLeader({ from, to, ink }: { from: Point; to: Point; ink: string }) {
  return <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={ink} vectorEffect="non-scaling-stroke" />;
}

function CallErrorLabel({
  label,
  ink,
  scale,
  children
}: {
  label: Point;
  ink: string;
  scale: number;
  children: string;
}) {
  return (
    <text
      className={styles.errorCount}
      x={label.x}
      y={label.y - callErrorBaselineOffset / scale}
      style={{ fill: ink, fontSize: callErrorFontSize(scale) }}
      textAnchor="middle"
    >
      {children}
    </text>
  );
}
