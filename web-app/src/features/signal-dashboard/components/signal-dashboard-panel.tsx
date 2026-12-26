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

import { useState } from 'react';
import { DownOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { Button, Dropdown, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { useSourceScopedValue } from '@/shared/query-context';
import type { DashboardViewProps } from '../model/signal-dashboard-view-model';
import { isNativeMonitorPanel } from '../model/signal-dashboard-authoring';
import {
  appliedPanelInput,
  dashboardPanelTitle,
  needsMonitorField,
  panelMessages,
  panelExplorePaths
} from '../model/dashboard-panel-presentation';
import { DashboardAnnotationsContext } from '@/platform/perses';
import { chartAnnotations } from '../model/dashboard-chart-annotations';
import { DashboardPanelRuntime } from '../runtime/dashboard-panel-runtime';
import { DashboardLinks } from './dashboard-links';
import { dashboardLinkValues, dashboardVariableScopes } from '../model/dashboard-variable-values';
import styles from './signal-dashboard-panel.module.css';

type Props = DashboardViewProps & {
  restoreFocus?: ((id: string, button: HTMLButtonElement | null) => void) | undefined;
  repeatLabel?: string | undefined;
  panelId: string;
  select: (id: string) => void;
  selected: string | undefined;
};
export function SignalDashboardPanel(props: Props) {
  const { t } = useTranslation();
  const doc = props.state.document!;
  const panel = doc.spec.panels[props.panelId]!;
  const referenced = new Set<string>();
  for (const entry of panel.spec.queries)
    for (const [name, value] of Object.entries(entry.spec.plugin.spec.query.context ?? {})) {
      if (value === '$' + '{' + name + '}') referenced.add(name);
    }
  const scopes = dashboardVariableScopes(doc, props.state.variables, referenced);
  if (!scopes.length) return <p role="alert">{t('signalDashboard.queryFailures.invalid')}</p>;
  return (
    <>
      {scopes.map(scope => (
        <PanelInstance
          key={JSON.stringify(scope.labels)}
          {...props}
          state={{ ...props.state, variables: scope.values }}
          variableLabel={scopes.length > 1 ? scope.labels.join(' · ') : (props.repeatLabel ?? '')}
        />
      ))}
    </>
  );
}

function PanelInstance(props: Props & { variableLabel: string }) {
  const { state, panelId, select, selected, variableLabel, restoreFocus } = props;
  const { t } = useTranslation();
  const panel = state.document!.spec.panels[panelId]!;
  const blank = needsMonitorField(panel);
  const input = blank ? undefined : appliedPanelInput(state, panelId);
  const source = JSON.stringify([input, state.timeWindow, state.variables, state.refreshRevision]);
  const { value: cancelled, setValue: setCancelled } = useSourceScopedValue(source, false);
  const [revision, setRevision] = useState(0);
  const links = panelExplorePaths(state, input);
  const messages = panelMessages(t, cancelled, isNativeMonitorPanel(panel));
  const retry = () => {
    setCancelled(false);
    setRevision(value => value + 1);
  };
  return (
    <div className={styles.instance}>
      <DashboardPanelHeader
        restoreFocus={restoreFocus}
        variableLabel={variableLabel}
        variables={dashboardLinkValues(state.document!, state.variables)}
        panel={panel}
        title={dashboardPanelTitle(state.document!, panelId)}
        panelId={panelId}
        editing={!!state.editor}
        selected={selected}
        select={select}
        links={links}
      />
      {input ? (
        <DashboardAnnotationsContext.Provider
          value={
            state.validView && !cancelled ? chartAnnotations(panel.spec.plugin.kind, state, panelId, revision) : []
          }
        >
          <DashboardPanelRuntime
            rowAccess={rowAccess(state)}
            key={state.runtimeIdentity}
            {...input}
            panelId={panelId}
            timeZone={state.timeZone}
            refreshRevision={state.refreshRevision + revision}
            enabled={state.validView && !cancelled}
            messages={messages}
            actions={{ retry, cancel: () => setCancelled(true), cancelled }}
            className={styles.runtime}
          />
        </DashboardAnnotationsContext.Provider>
      ) : (
        <Typography.Paragraph role="status">
          {blank ? t('signalDashboard.native.selectField') : messages.inactive}
        </Typography.Paragraph>
      )}
    </div>
  );
}

function DashboardPanelHeader({
  title,
  restoreFocus,
  variableLabel,
  variables,
  panel,
  panelId,
  editing,
  selected,
  select,
  links
}: {
  restoreFocus: Props['restoreFocus'];
  variableLabel: string;
  variables: DashboardViewProps['state']['variables'];
  title: string;
  panel: NonNullable<DashboardViewProps['state']['document']>['spec']['panels'][string];
  panelId: string;
  editing: boolean;
  selected: string | undefined;
  select: (id: string) => void;
  links: (string | undefined)[];
}) {
  const { t } = useTranslation();
  return (
    <header className={styles.panelHeader} data-dashboard-drag-handle>
      <h3>
        {editing ? (
          <button
            ref={button => restoreFocus?.(panelId, button)}
            data-dashboard-edit-panel
            className={styles.selectPanel}
            type="button"
            aria-pressed={selected === panelId}
            onClick={() => select(panelId)}
          >
            {title}
          </button>
        ) : (
          title
        )}
      </h3>
      {variableLabel && <span>{variableLabel}</span>}
      <Space size="small" wrap>
        <DashboardLinks links={panel.spec.links} variables={variables} />
        <PanelExploreLinks paths={links} />
      </Space>
      {panel.spec.plugin.kind === 'TracingGanttChart' && (
        <Typography.Text type="secondary">{t('signalDashboard.addFixedTrace')}</Typography.Text>
      )}
    </header>
  );
}

function PanelExploreLinks({ paths }: { paths: (string | undefined)[] }) {
  const { t } = useTranslation();
  if (paths.length === 1 && paths[0]) return <Link to={paths[0]}>{t('signalDashboard.openExplore')}</Link>;
  const items = paths.flatMap((path, index) =>
    path
      ? [
          {
            key: String(index),
            label: <Link to={path}>{t('signalDashboard.dataQuery') + ' ' + String.fromCharCode(65 + index)}</Link>
          }
        ]
      : []
  );
  if (!items.length) return null;
  return (
    <Dropdown menu={{ items }} trigger={['click']}>
      <Button type="link" size="small" aria-haspopup="menu">
        {t('signalDashboard.openExplore')}
        <DownOutlined aria-hidden />
      </Button>
    </Dropdown>
  );
}

function rowAccess(state: DashboardViewProps['state']) {
  return {
    key: state.document!.metadata.name,
    revision: state.active?.revision,
    editing: !!state.editor,
    canWrite: state.canWrite
  };
}
