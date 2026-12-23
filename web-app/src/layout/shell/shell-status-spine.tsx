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

import { Modal, Popover } from 'antd';
import type { TFunction } from 'i18next';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';

import type {
  RuntimeCollectorsStatus,
  RuntimeStatusPresentation,
  RuntimeStatusRequestFailure,
  RuntimeStatusViewModel
} from '@/features/runtime-status';
import { settingsPaths } from '@/shared/settings/settings-routes';

import styles from './hertzbeat-shell-status.module.css';

export function ShellStatusSpine({
  compact = false,
  locale,
  runtime,
  t
}: {
  compact?: boolean;
  locale: string | undefined;
  runtime: RuntimeStatusViewModel;
  t: TFunction;
}) {
  const { snapshot } = runtime;
  const common = {
    locale,
    t,
    loading: runtime.state === 'loading',
    requestFailure: runtime.state === 'request-failed' ? runtime.failure : undefined,
    observedAt: snapshot?.observedAt
  };
  const slots: StatusSlotProps[] = [
    {
      ...common,
      id: 'server',
      label: t('shell.status.server'),
      managementPath: settingsPaths.system,
      status: snapshot?.server
    },
    {
      ...common,
      id: 'greptime',
      label: t('shell.status.greptime'),
      managementPath: settingsPaths.deployment,
      status: snapshot?.storage
    },
    {
      ...common,
      id: 'collector',
      label: t('shell.status.collector'),
      managementPath: settingsPaths.collectors,
      status: snapshot?.collectors,
      collectorCounts: snapshot?.collectors,
      lastReportedAt: snapshot ? observedCollectorReportTime(snapshot.collectors) : undefined
    }
  ];
  return (
    <div className={styles.statusSpine} aria-label={t('shell.status.summary')}>
      {compact ? <StatusSummary slots={slots} t={t} /> : slots.map(slot => <StatusSlot key={slot.id} {...slot} />)}
    </div>
  );
}

type StatusSlotProps = {
  collectorCounts?: RuntimeCollectorsStatus | undefined;
  id: string;
  label: string;
  loading?: boolean | undefined;
  lastReportedAt?: string | null | undefined;
  locale?: string | undefined;
  managementPath: string;
  observedAt?: string | null | undefined;
  requestFailure?: RuntimeStatusRequestFailure | undefined;
  status?: RuntimeStatusPresentation | undefined;
  t: TFunction;
};

function StatusSummary({ slots, t }: { slots: StatusSlotProps[]; t: TFunction }) {
  const [open, setOpen] = useState(false);
  const states = slots.map(statusSlotState);
  const priority = ['unavailable', 'degraded', 'unknown', 'loading'] as const;
  const state = priority.find(value => states.includes(value)) ?? 'available';
  const label = t('shell.status.summary');
  const value = t(`shell.status.state.${state}`);
  return (
    <>
      <button
        className={`${styles.statusSlot} ${styles.statusSummary}`}
        data-status={state}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`${label}: ${value}`}
        onClick={() => setOpen(true)}
      >
        <span className={styles.statusDot} aria-hidden="true" />
        <span className={styles.statusSummaryText}>
          {label}
          <small className={styles.statusValue}>{value}</small>
        </span>
      </button>
      <Modal title={label} open={open} footer={null} onCancel={() => setOpen(false)} destroyOnHidden>
        <div className={styles.statusOverview}>
          {slots.map(slot => (
            <StatusDetails key={slot.id} slot={slot} onNavigate={() => setOpen(false)} />
          ))}
        </div>
      </Modal>
    </>
  );
}

function StatusDetails({
  slot,
  detailsId,
  onNavigate
}: {
  slot: StatusSlotProps;
  detailsId?: string;
  onNavigate?: () => void;
}) {
  const state = statusSlotState(slot);
  return (
    <div
      className={styles.statusPopover}
      data-status={state}
      id={detailsId}
      role={detailsId ? 'dialog' : 'group'}
      aria-label={slot.t('shell.status.details', { label: slot.label })}
    >
      <div className={styles.statusPopoverHeader}>
        <strong>{slot.label}</strong>
        <span>{slot.t(`shell.status.state.${state}`)}</span>
      </div>
      <ul className={styles.statusPopoverEvidence}>
        {statusContextItems(slot).map((item, index) => (
          <li key={`${slot.id}-${index}`}>{item}</li>
        ))}
      </ul>
      <Link className={styles.statusPopoverLink} to={slot.managementPath} onClick={onNavigate}>
        {slot.t('shell.status.openManagement')}
      </Link>
    </div>
  );
}

function StatusSlot(props: StatusSlotProps) {
  const detailsId = useId();
  const [open, setOpen] = useState(false);
  const state = statusSlotState(props);
  const stateLabel = props.t(`shell.status.state.${state}`);
  const context = statusContextItems(props).join(' · ');
  const description = `${props.label}: ${stateLabel} · ${context}`;
  return (
    <Popover
      content={<StatusDetails slot={props} detailsId={detailsId} />}
      open={open}
      placement="bottomLeft"
      trigger="click"
      onOpenChange={setOpen}
    >
      <button
        className={styles.statusSlot}
        data-status={state}
        data-testid={`shell-status-${props.id}`}
        type="button"
        aria-controls={detailsId}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={description}
        title={description}
      >
        <span className={styles.statusDot} aria-hidden="true" />
        <span className={styles.statusLabel}>{props.label}</span>
        <small className={styles.statusValue}>{stateLabel}</small>
      </button>
    </Popover>
  );
}

function statusSlotState(props: StatusSlotProps) {
  if (props.loading) return 'loading';
  if (props.requestFailure) return 'unavailable';
  return props.status?.status ?? 'unavailable';
}

function statusContextItems(props: StatusSlotProps) {
  if (props.requestFailure) return [props.t(`shell.status.request.${props.requestFailure}`)];
  const observed = props.observedAt
    ? props.t('shell.status.currentStatusObservedAt', { time: formatObservedAt(props.observedAt, props.locale) })
    : null;
  const counts = collectorCountsContexts(props.collectorCounts, props.t);
  const collectorReport = collectorReportContext(props.lastReportedAt, props.collectorCounts, props.locale, props.t);
  const reason = statusReasonContext(props);
  const items = [observed, collectorReport, ...counts, reason].filter((item): item is string => Boolean(item));
  return items.length > 0 ? items : [props.t('shell.status.notObserved')];
}

function statusReasonContext(props: StatusSlotProps) {
  if (props.status?.errorCode === 'collector_status_unavailable') {
    const total = props.collectorCounts?.total;
    const online = props.collectorCounts?.online;
    if (total !== null && total !== undefined && online !== null && online !== undefined) {
      const offline = Math.max(0, total - online);
      if (offline > 0) return props.t('shell.status.collectorOfflineCount', { count: offline });
    }
  }
  return props.status?.errorCode ? props.t(`shell.status.reason.${props.status.errorCode}`) : null;
}

function collectorReportContext(
  lastReportedAt: string | null | undefined,
  counts: RuntimeCollectorsStatus | undefined,
  locale: string | undefined,
  t: TFunction
) {
  if (lastReportedAt === undefined) return null;
  if (lastReportedAt === null && counts?.online !== null && counts?.online !== undefined && counts.online > 0)
    return null;
  if (lastReportedAt === null) return t('shell.status.collectorNotReported');
  return t('shell.status.collectorLastReportedAt', { time: formatObservedAt(lastReportedAt, locale) });
}

function observedCollectorReportTime(collectors: RuntimeCollectorsStatus) {
  if (collectors.status === 'available' || collectors.status === 'degraded') return collectors.lastReportedAt;
  return undefined;
}

function collectorCountsContexts(counts: RuntimeCollectorsStatus | undefined, t: TFunction) {
  if (!counts || counts.total === null || counts.online === null || counts.runtimeHealthy === null) return [];
  return [
    t('shell.status.collectorOnlineCount', { total: counts.total, online: counts.online }),
    t('shell.status.collectorRuntimeHealthyCount', { count: counts.runtimeHealthy })
  ];
}

function formatObservedAt(value: string, locale: string | undefined) {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(
    Date.parse(value)
  );
}
