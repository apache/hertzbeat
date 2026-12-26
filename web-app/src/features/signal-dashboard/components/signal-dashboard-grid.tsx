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
import { useRef, useState } from 'react';
import { Button, Input } from 'antd';
import { RightOutlined, DeleteOutlined } from '@ant-design/icons';
import { DisclosureContent } from '@/shared/disclosure/disclosure-content';
import { useTranslation } from 'react-i18next';
import { DashboardGridCanvas, type DashboardGridProps } from './dashboard-grid-canvas';
import styles from './dashboard-groups.module.css';

export function SignalDashboardGrid(props: DashboardGridProps) {
  const { state, actions, group } = props;
  const { t } = useTranslation();
  const [viewOpen, setViewOpen] = useState<boolean>();
  const [dragHeight, setDragHeight] = useState<number>();
  const host = useRef<HTMLDivElement>(null);
  const doc = state.document!;
  const { grid, multiple, editable, open } = groupView(props, viewOpen);
  const title = grid.display?.title ?? t('signalDashboard.groupName', { count: group + 1 });
  const display = (name: string, expanded: boolean) => {
    const next = structuredClone(doc);
    const layout = next.spec.layouts[grid.layoutIndex]!;
    if (layout.kind === 'Tabs' && grid.tabIndex !== undefined) layout.spec.tabs[grid.tabIndex]!.name = name;
    else layout.spec.display = { title: name, collapse: { open: expanded } };
    actions.update(next);
  };
  const remove = () => {
    const next = structuredClone(doc);
    const layout = next.spec.layouts[grid.layoutIndex]!;
    if (layout.kind === 'Tabs' && grid.tabIndex !== undefined && layout.spec.tabs.length > 1) {
      layout.spec.tabs.splice(grid.tabIndex, 1);
      layout.spec.defaultTab = Math.min(layout.spec.defaultTab ?? 0, layout.spec.tabs.length - 1);
    } else next.spec.layouts.splice(grid.layoutIndex, 1);
    actions.update(next);
  };
  return (
    <div
      ref={host}
      className={styles.group}
      data-dashboard-group={group}
      data-editable={editable}
      style={{ height: dragHeight }}
    >
      {(grid.display || multiple) && (
        <GroupHeading
          title={title}
          open={open}
          editable={editable}
          toggle={() => (editable && grid.tabIndex === undefined ? display(title, !open) : setViewOpen(!open))}
          rename={name => display(name, open)}
          remove={editable && !grid.items.length && multiple ? remove : undefined}
        />
      )}
      <DisclosureContent open={open}>
        <DashboardGridCanvas {...props} editable={editable} host={host} setDragHeight={setDragHeight} />
      </DisclosureContent>
    </div>
  );
}

function groupView({ state, group }: DashboardGridProps, viewOpen: boolean | undefined) {
  const grids = dashboardGrids(state.document!.spec.layouts);
  const grid = grids[group]!;
  const saved = grid.display?.collapse?.open ?? true;
  return {
    grid,
    multiple: grids.length > 1,
    editable: !!state.editor && state.editor.mode !== 'upgrade' && !state.busy,
    open: state.editor && grid.tabIndex === undefined ? saved : (viewOpen ?? saved)
  };
}
function GroupHeading({
  title,
  open,
  editable,
  toggle,
  rename,
  remove
}: {
  title: string;
  open: boolean;
  editable: boolean;
  toggle: () => void;
  rename: (name: string) => void;
  remove: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <header className={styles.groupHeader}>
      <Button
        type="text"
        size="small"
        aria-expanded={open}
        aria-label={title}
        icon={<RightOutlined data-hb-disclosure-chevron aria-hidden />}
        onClick={toggle}
      >
        {editable ? undefined : title}
      </Button>
      {editable && (
        <Input
          size="small"
          variant="borderless"
          aria-label={t('signalDashboard.panelGroup')}
          value={title}
          maxLength={128}
          onChange={event => rename(event.target.value)}
        />
      )}
      {remove && (
        <Button
          type="text"
          size="small"
          aria-label={t('signalDashboard.removeGroup')}
          icon={<DeleteOutlined />}
          onClick={remove}
        />
      )}
    </header>
  );
}
