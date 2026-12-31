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

import { DownOutlined } from '@ant-design/icons';
import { Button, Dropdown, Modal, Popconfirm, Space, Typography, type MenuProps } from 'antd';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { monitorStatusCodes, type Monitor, type MonitorAction } from '../model/monitor-contract';
import type { MonitorExportFormat } from '../model/monitor-export-model';

import { MonitorExportButton } from './monitor-export-button';
import styles from './monitor-list.module.css';
import table from './monitor-list-table.module.css';

type Runner = (action: MonitorAction, ids: number[]) => void | Promise<void>;

type RowActionProps = {
  monitor: Monitor;
  open: (id: number, mode: 'view' | 'edit') => void;
  run: Runner;
  disabled: boolean;
  canWrite: boolean;
  canDelete: boolean;
};

type RowMenuProps = Omit<RowActionProps, 'open'>;

export function MonitorRowActions({ open, ...props }: RowActionProps) {
  const { monitor, canWrite, canDelete, disabled } = props;
  const { t } = useTranslation();
  return (
    <div className={table.rowActions} data-hb-row-actions role="group" aria-label={monitor.name}>
      <Button size="small" color="primary" variant="text" disabled={disabled} onClick={() => open(monitor.id, 'view')}>
        {t('common.view')}
      </Button>
      {canWrite && (
        <Button size="small" type="text" disabled={disabled} onClick={() => open(monitor.id, 'edit')}>
          {t('common.edit')}
        </Button>
      )}
      {(canWrite || canDelete) && (
        <MonitorRowMenu key={`${monitor.id}:${monitor.status}:${canWrite}:${canDelete}:${disabled}`} {...props} />
      )}
    </div>
  );
}

function useRowCommands({ monitor, canWrite, canDelete, run }: RowMenuProps) {
  const { t } = useTranslation();
  const [modal, holder] = Modal.useModal();
  const toggle = monitor.status === monitorStatusCodes.paused ? 'enable' : 'pause';
  const item = (action: MonitorAction) => {
    const label = t(`monitorActions.${action}`);
    const deleting = action === 'delete';
    return {
      key: action,
      label,
      danger: deleting,
      onClick: () => {
        const apply = () => void run(action, [monitor.id]);
        if (action === 'copy') return apply();
        const title = action === 'enable' ? 'monitorActions.rowEnableConfirm' : 'monitorActions.rowPauseConfirm';
        modal.confirm({
          title: deleting ? t('monitorActions.deleteConfirm') : t(title, { name: monitor.name }),
          content: deleting && monitor.name,
          okText: label,
          okButtonProps: { danger: deleting },
          autoFocusButton: 'cancel',
          onOk: apply
        });
      }
    };
  };
  const items: MenuProps['items'] = [];
  if (canWrite) items.push(item('copy'), item(toggle));
  if (canWrite && canDelete) items.push({ type: 'divider' });
  if (canDelete) items.push(item('delete'));
  return { items, holder };
}

function MonitorRowMenu(props: RowMenuProps) {
  const { monitor, disabled } = props;
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { items, holder } = useRowCommands(props);
  return (
    <>
      <Dropdown
        trigger={['click']}
        disabled={disabled}
        open={open}
        onOpenChange={setOpen}
        autoFocus
        destroyOnHidden
        menu={{ items, 'aria-label': monitor.name, onClick: () => button.current?.focus() }}
      >
        <Button
          size="small"
          ref={button}
          type="text"
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={disabled}
          onKeyDown={event => {
            if (event.key !== 'ArrowDown') return;
            event.preventDefault();
            setOpen(true);
          }}
        >
          {t('monitorActions.more')} <DownOutlined aria-hidden />
        </Button>
      </Dropdown>
      {holder}
    </>
  );
}

export function MonitorBulkActions({
  selectedIds,
  run,
  exportSelected,
  canWrite,
  canDelete,
  canExport,
  clearSelection,
  disabled
}: {
  selectedIds: number[];
  run: (action: MonitorAction) => void | Promise<void>;
  exportSelected: (format: MonitorExportFormat) => Promise<boolean>;
  canWrite: boolean;
  canDelete: boolean;
  canExport: boolean;
  clearSelection: () => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  if (selectedIds.length === 0 || (!canWrite && !canDelete && !canExport)) return null;
  return (
    <div className={styles.bulk}>
      <Typography.Text>{t('monitorActions.selected', { count: selectedIds.length })}</Typography.Text>
      <Space wrap>
        {canWrite &&
          (['enable', 'pause'] as const).map(action => {
            const title =
              action === 'enable' ? 'monitorActions.selectedEnableConfirm' : 'monitorActions.selectedPauseConfirm';
            return (
              <Popconfirm
                key={action}
                title={t(title, { count: selectedIds.length })}
                onConfirm={() => void run(action)}
              >
                <Button disabled={disabled}>{t(`monitorActions.${action}`)}</Button>
              </Popconfirm>
            );
          })}
        {canExport ? (
          <MonitorExportButton label={t('monitor.export.selected')} disabled={disabled} onExport={exportSelected} />
        ) : null}
        <Button disabled={disabled} onClick={clearSelection}>
          {t('monitorActions.clearSelection')}
        </Button>
        {canDelete ? (
          <Popconfirm title={t('monitorActions.deleteConfirm')} onConfirm={() => void run('delete')}>
            <Button danger disabled={disabled}>
              {t('monitorActions.delete')}
            </Button>
          </Popconfirm>
        ) : null}
      </Space>
    </div>
  );
}
