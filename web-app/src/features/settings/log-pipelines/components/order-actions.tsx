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

import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import type { OrderAction } from '../model/log-pipeline';
import styles from './log-pipelines.module.css';

export function OrderActions({
  kind,
  index,
  count,
  disableRemove = false,
  change
}: {
  kind: 'pipeline' | 'processor' | 'category';
  index: number;
  count: number;
  disableRemove?: boolean;
  change: (action: OrderAction) => void;
}) {
  const { t } = useTranslation();
  const item = t('logPipelines.' + kind + 'N', { n: index + 1 });
  return (
    <div className={styles.actions}>
      <Button
        data-testid={kind + '-up'}
        aria-label={t('logPipelines.up', { item })}
        disabled={index === 0}
        icon={<ArrowUpOutlined />}
        onClick={() => change('up')}
      />
      <Button
        data-testid={kind + '-down'}
        aria-label={t('logPipelines.down', { item })}
        disabled={index + 1 === count}
        icon={<ArrowDownOutlined />}
        onClick={() => change('down')}
      />
      <Button
        danger
        data-testid={kind + '-remove'}
        disabled={disableRemove}
        aria-label={t('logPipelines.remove', { item })}
        icon={<DeleteOutlined />}
        onClick={() => change('remove')}
      />
    </div>
  );
}
