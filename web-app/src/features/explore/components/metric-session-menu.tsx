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

import {
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  LinkOutlined,
  MoreOutlined,
  PushpinFilled,
  PushpinOutlined
} from '@ant-design/icons';
import { App, Dropdown, Input } from 'antd';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { copyBrowserText } from '@/shared/browser-clipboard';
import type { MetricSessionEntry as Row } from '../model/metric-session-entry';
import styles from './metric-session-workspace.module.css';

type Props = {
  row: Row;
  menu: RefObject<HTMLButtonElement>;
  edit: () => void;
  pin: () => void;
  duplicate: () => void;
  remove: () => void;
};

export function MetricSessionMenu({ row, menu, edit, pin, duplicate, remove }: Props) {
  const { t } = useTranslation();
  const share = useSessionLink(row.sharePath);
  return (
    <Dropdown
      autoFocus
      trigger={['click']}
      placement="bottomRight"
      menu={{
        items: [
          { key: 'rename', label: t('explore.desk.renameSession'), icon: <EditOutlined aria-hidden />, onClick: edit },
          {
            key: 'pin',
            label: t(row.pinned ? 'explore.desk.unpin' : 'explore.desk.pin'),
            icon: row.pinned ? <PushpinFilled aria-hidden /> : <PushpinOutlined aria-hidden />,
            onClick: pin
          },
          {
            key: 'copy',
            label: t('explore.desk.duplicateSession'),
            icon: <CopyOutlined aria-hidden />,
            onClick: duplicate
          },
          {
            key: 'share',
            label: t('explore.desk.copyLink'),
            icon: <LinkOutlined aria-hidden />,
            disabled: !row.sharePath,
            onClick: () => void share()
          },
          {
            key: 'remove',
            label: t('explore.desk.removeSession'),
            icon: <DeleteOutlined aria-hidden />,
            onClick: remove
          }
        ]
      }}
    >
      <button
        ref={menu}
        type="button"
        className={styles.entryActions}
        aria-label={t('explore.desk.sessionActions', { name: row.label })}
        aria-haspopup="menu"
      >
        <MoreOutlined aria-hidden />
      </button>
    </Dropdown>
  );
}

function useSessionLink(sharePath: string | undefined) {
  const { t } = useTranslation();
  const { message, modal } = App.useApp();
  return async () => {
    if (!sharePath) return;
    const url = new URL(sharePath, window.location.origin).href;
    try {
      await copyBrowserText(url);
      void message.success(t('explore.share.success'));
    } catch {
      modal.info({
        title: t('explore.desk.copyLink'),
        content: <Input aria-label={t('explore.desk.copyLink')} readOnly value={url} onFocus={e => e.target.select()} />
      });
    }
  };
}
