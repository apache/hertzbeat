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

import { Button } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './metric-inventory-table.module.css';

export function RegisteredMetric({
  name,
  formula,
  busy,
  select,
  edit,
  remove
}: {
  name: string;
  formula: string;
  busy: boolean;
  select: () => void;
  edit: () => void;
  remove: () => void;
}) {
  const { t } = useTranslation();
  const [confirm, deleting] = useState(false);
  return (
    <li className={styles.controls}>
      <strong>{name}</strong>
      <code>{formula}</code>
      <Button size="small" disabled={busy} onClick={select}>
        {t('explore.metricInventory.useMetric')}
      </Button>
      <Button size="small" disabled={busy} onClick={edit}>
        {t('common.edit')}
      </Button>
      {confirm ? (
        <>
          <Button danger size="small" disabled={busy} onClick={remove}>
            {t('explore.derivedMetrics.confirmDelete')}
          </Button>
          <Button size="small" disabled={busy} onClick={() => deleting(false)}>
            {t('common.cancel')}
          </Button>
        </>
      ) : (
        <Button size="small" disabled={busy} onClick={() => deleting(true)}>
          {t('common.delete')}
        </Button>
      )}
    </li>
  );
}
