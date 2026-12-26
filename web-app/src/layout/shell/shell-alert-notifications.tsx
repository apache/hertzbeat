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

import { BellOutlined, MutedOutlined, SoundOutlined } from '@ant-design/icons';
import { Badge, Button, Empty, Popover, Spin, Tag, Tooltip } from 'antd';
import type { TFunction } from 'i18next';

import type { ShellAlertNotificationState } from '@/features/alert/shell';

import styles from './hertzbeat-shell.module.css';

export function ShellAlertNotifications({
  state,
  t,
  onOpenAlerts
}: {
  state: ShellAlertNotificationState;
  t: TFunction;
  onOpenAlerts: () => void;
}) {
  const total = state.count.kind === 'ready' ? state.count.total : 0;
  const label = total > 0 ? t('shell.actions.alertsWithCount', { count: total }) : t('shell.actions.alerts');
  return (
    <div className={styles.alertNotificationActions}>
      <Popover
        open={state.previewOpen}
        placement="bottomRight"
        trigger="click"
        title={<strong>{t('shell.alerts.title')}</strong>}
        content={<AlertNotificationContent state={state} t={t} onOpenAlerts={onOpenAlerts} />}
        onOpenChange={state.setPreviewOpen}
      >
        <Badge count={total} overflowCount={99} size="small">
          <Button className={styles.headerAction ?? ''} type="text" aria-label={label} icon={<BellOutlined />} />
        </Badge>
      </Popover>
      <SoundControl state={state} t={t} />
    </div>
  );
}

function SoundControl({ state, t }: { state: ShellAlertNotificationState; t: TFunction }) {
  const label = soundControlLabel(state.sound, t);
  const muted = state.sound.kind !== 'ready' || state.sound.muted;
  const disabled = state.sound.kind !== 'ready' || !state.sound.canToggle || state.sound.saving;
  return (
    <Tooltip title={label} trigger={['hover', 'focus']}>
      <Button
        className={styles.headerAction ?? ''}
        type="text"
        aria-label={label}
        disabled={disabled}
        loading={state.sound.kind === 'ready' && state.sound.saving}
        icon={
          muted ? (
            <MutedOutlined className={styles.soundControlIcon} />
          ) : (
            <SoundOutlined className={styles.soundControlIcon} />
          )
        }
        onClick={() => void state.toggleSound()}
      />
    </Tooltip>
  );
}

function soundControlLabel(state: ShellAlertNotificationState['sound'], t: TFunction) {
  if (state.kind === 'loading') return t('shell.alerts.soundLoading');
  if (state.kind === 'permission') return t('common.permission.roleRequiredDescription');
  if (state.kind === 'unavailable') return t('shell.alerts.soundUnavailable');
  if (state.kind === 'error') return t('shell.alerts.soundError');
  if (!state.canToggle) return t('shell.alerts.soundReadOnly');
  if (state.saving) return t('shell.alerts.soundSaving');
  if (state.failure === 'save_failed') return t('shell.alerts.soundSaveFailed');
  if (state.muted) return t('shell.alerts.soundMuted');
  if (state.permission === 'denied') return t('shell.alerts.soundEnabledBrowserDenied');
  if (state.permission === 'unsupported') return t('shell.alerts.soundEnabledBrowserUnsupported');
  return t('shell.alerts.soundEnabled');
}

function AlertNotificationContent({
  state,
  t,
  onOpenAlerts
}: {
  state: ShellAlertNotificationState;
  t: TFunction;
  onOpenAlerts: () => void;
}) {
  return (
    <div className={styles.alertPopover}>
      <AlertNotificationList state={state.list} t={t} />
      <Button type="text" block onClick={onOpenAlerts}>
        {t('shell.alerts.openCenter')}
      </Button>
    </div>
  );
}

function AlertNotificationList({ state, t }: { state: ShellAlertNotificationState['list']; t: TFunction }) {
  if (state.kind === 'loading') {
    return (
      <div className={styles.alertPopoverState}>
        <Spin size="small" />
        <span>{t('shell.alerts.loading')}</span>
      </div>
    );
  }
  if (state.kind === 'empty')
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('shell.alerts.empty')} />;
  if (state.kind === 'unavailable') {
    return <div className={styles.alertPopoverState}>{t('shell.alerts.unavailable')}</div>;
  }
  if (state.kind === 'permission') {
    return <div className={styles.alertPopoverState}>{t('common.permission.roleRequiredDescription')}</div>;
  }
  if (state.kind === 'error') return <div className={styles.alertPopoverState}>{t('shell.alerts.error')}</div>;
  return (
    <div className={styles.alertNotificationList} role="list">
      {state.items.map(item => (
        <div className={styles.alertNotificationItem} role="listitem" key={item.id}>
          <div className={styles.alertNotificationTitle}>
            <strong title={item.title}>{item.title}</strong>
            {item.severity ? (
              <Tag color={severityColor(item.severity)}>{t(`alert.severity.${item.severity}`)}</Tag>
            ) : null}
          </div>
          {item.detail ? <span title={item.detail}>{item.detail}</span> : null}
          {item.updatedAt ? <small>{item.updatedAt}</small> : null}
        </div>
      ))}
    </div>
  );
}

function severityColor(severity: 'info' | 'warning' | 'critical' | 'emergency') {
  if (severity === 'warning') return 'gold';
  if (severity === 'critical' || severity === 'emergency') return 'red';
  return 'blue';
}
