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

import { dashboardGrids } from '@/platform/perses';
import ReactGridLayout, { useContainerWidth, verticalCompactor, type Layout } from 'react-grid-layout';
import { useRef, useState, type RefObject } from 'react';
import { Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import type { DashboardViewProps } from '../model/signal-dashboard-view-model';
import { moveDashboardPanel, updateDashboardLayout } from '../model/signal-dashboard-authoring';
import { dashboardDisplayItems } from '../model/dashboard-repeat-layout';
import { SignalDashboardPanel } from './signal-dashboard-panel';
import styles from './signal-dashboard.module.css';

export type DashboardGridProps = DashboardViewProps & {
  restoreFocus: (id: string, button: HTMLButtonElement | null) => void;
  group: number;
  select: (id: string) => void;
  selected: string | undefined;
};

type CanvasProps = DashboardGridProps & {
  editable: boolean;
  host: RefObject<HTMLDivElement>;
  setDragHeight: (height: number | undefined) => void;
};

export function DashboardGridCanvas(props: CanvasProps) {
  const { t } = useTranslation();
  const { width, containerRef } = useContainerWidth({ initialWidth: 960 });
  const [invalidLayout, setInvalidLayout] = useState(false);
  const moving = useRef(false);
  const onMove = () => {
    moving.current = true;
  };
  const { state, group, editable, host, setDragHeight } = props;
  const doc = state.document!;
  const interactive = editable && width >= 640;
  const items = dashboardGrids(doc.spec.layouts)[group]!.items;
  const panels = dashboardDisplayItems(items, doc, state.variables, !!state.editor, width < 640);
  const apply = (next: Layout, to?: number, id?: string) => {
    moving.current = false;
    setInvalidLayout(!applyGridLayout(props, next, to, id));
  };
  return (
    <div data-dashboard-canvas ref={containerRef as RefObject<HTMLDivElement>} className={styles.grid}>
      {invalidLayout && (
        <Typography.Paragraph role="alert" type="danger">
          {t('signalDashboard.invalidLayout')}
        </Typography.Paragraph>
      )}
      <ReactGridLayout
        width={width}
        layout={panels.map(panel => gridCell(panel, interactive))}
        gridConfig={{ cols: 24, rowHeight: 38, margin: [8, 8], containerPadding: [0, 0] }}
        compactor={{
          ...verticalCompactor,
          // RGL also compacts on prop changes. Preserve explicit coordinates until a gesture moves a panel.
          compact: (items, cols) => (moving.current ? verticalCompactor.compact(items, cols) : items)
        }}
        dragConfig={{ enabled: interactive, handle: '[data-dashboard-drag-handle]', cancel: 'button,a' }}
        resizeConfig={{ enabled: interactive, handles: ['se'] }}
        onDragStart={() => setDragHeight(host.current?.offsetHeight)}
        onDrag={onMove}
        onResize={onMove}
        onDragStop={(next, _, item, _placeholder, event) => {
          const to = dropGroup(host.current, event);
          setDragHeight(undefined);
          apply(next, to, item?.i);
        }}
        onResizeStop={next => apply(next)}
      >
        {panels.map(({ key, id, variables, label }) => (
          <div
            key={key}
            data-selected={(editable && id === props.selected) || undefined}
            data-panel-id={id}
            className={styles.panel}
          >
            <SignalDashboardPanel {...props} state={{ ...state, variables }} panelId={id} repeatLabel={label} />
          </div>
        ))}
      </ReactGridLayout>
    </div>
  );
}

function gridCell({ key: i, x, y, w, h }: ReturnType<typeof dashboardDisplayItems>[number], interactive: boolean) {
  return { i, x, y, w, h, minW: 1, maxW: 24, minH: 1, maxH: 100, static: !interactive };
}

function applyGridLayout({ state, actions, group }: DashboardGridProps, next: Layout, to = group, id?: string) {
  const doc = state.document!;
  try {
    const updated =
      id && to !== group ? moveDashboardPanel(doc, id, to) : updateDashboardLayout(doc, next.map(dashboardItem), group);
    actions.update(updated);
    return true;
  } catch {
    return false;
  }
}

function dashboardItem({ i, x, y, w, h }: Layout[number]) {
  return { x, y, width: w, height: h, content: { $ref: '#/spec/panels/' + i } };
}

function dropGroup(host: HTMLDivElement | null, event: Event) {
  const pointer = 'clientY' in event ? (event as MouseEvent) : (event as TouchEvent).changedTouches?.[0];
  if (!pointer || !host?.closest('[data-dashboard-layouts]')) return;
  for (const el of host.closest('[data-dashboard-layouts]')!.querySelectorAll<HTMLElement>('[data-dashboard-group]')) {
    const { top, bottom, left, right } = el.getBoundingClientRect();
    if (pointer.clientY >= top && pointer.clientY < bottom && pointer.clientX >= left && pointer.clientX < right)
      return Number(el.dataset.dashboardGroup);
  }
}
