/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { theme } from 'antd';
import type { KeyboardEvent } from 'react';
import { mapHealthColor } from './map-health';
import styles from './perses-service-map.module.css';

export type MapTarget = { kind: 'node' | 'edge'; id: string };
export type MapStatusDomain = 'runtime-health' | 'graph-status';
type TargetAction = (target: MapTarget | null) => void;

export function targetInteractions(
  token: ReturnType<typeof theme.useToken>['token'],
  selected: MapTarget | undefined,
  hovered: MapTarget | undefined,
  onSelect: TargetAction,
  onHover: TargetAction,
  neighbors: Set<string>
) {
  function color(
    kind: MapTarget['kind'],
    status: string,
    domain: MapStatusDomain = kind === 'edge' ? 'graph-status' : 'runtime-health'
  ) {
    if (domain === 'runtime-health') return mapHealthColor(token, status);
    if (status === 'healthy') return token.colorSuccess;
    if (status === 'warning' || status === 'degraded') return token.colorWarning;
    if (status === 'critical' || status === 'error') return token.colorError;
    return kind === 'edge' ? token.colorTextTertiary : token.colorTextQuaternary;
  }
  function targetProps(kind: MapTarget['kind'], id: string, name: string, description?: string) {
    const target = { kind, id };
    const select = () => onSelect(target);
    return {
      role: 'button',
      tabIndex: 0,
      'aria-label': name,
      ...(description ? { 'aria-description': description } : {}),
      'aria-pressed': selected?.kind === kind && selected.id === id,
      'data-hovered': hovered?.kind === kind && hovered.id === id,
      'data-muted': neighbors.size > 0 && !neighbors.has(id),
      'data-flow': Boolean(hovered) && neighbors.has(id),
      'data-map-kind': kind,
      'data-map-id': id,
      className: styles.target,
      onClick: select,
      onKeyDown: (event: KeyboardEvent<SVGElement>) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          select();
        }
      },
      onMouseEnter: () => onHover(target),
      onMouseLeave: () => onHover(null)
    };
  }
  return { color, targetProps };
}
