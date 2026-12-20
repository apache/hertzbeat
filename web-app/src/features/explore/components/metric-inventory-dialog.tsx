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

import { TableOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './metric-inventory-table.module.css';

type Props = { children: (close: () => void) => ReactNode };

export function MetricInventoryDialog({ children }: Props) {
  const { t } = useTranslation();
  const title = useId();
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const [open, setOpen] = useState(false);
  const close = () => dialog?.close();
  return (
    <>
      <Button
        type="text"
        size="small"
        icon={<TableOutlined aria-hidden />}
        aria-haspopup="dialog"
        onClick={() => {
          dialog?.showModal();
          setOpen(true);
        }}
      >
        {t('explore.metricInventory.open')}
      </Button>
      <dialog ref={setDialog} className={styles.dialog} aria-labelledby={title} onClose={() => setOpen(false)}>
        <header>
          <h2 id={title}>{t('explore.metricInventory.title')}</h2>
          <Button onClick={close}>{t('common.close')}</Button>
        </header>
        {open && children(close)}
      </dialog>
    </>
  );
}
