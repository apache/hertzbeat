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

import { Button, Input } from 'antd';
import { useTranslation } from 'react-i18next';
import { draftProcessor, reorder, type DraftPipeline, type OrderAction, type Processor } from '../model/log-pipeline';
import { OrderActions } from './order-actions';
import { ProcessorFields } from './processor-fields';
import styles from './log-pipelines.module.css';

type Props = {
  row: DraftPipeline;
  index: number;
  count: number;
  change: (next: DraftPipeline) => void;
  order: (action: OrderAction) => void;
};

function PipelineProperties({ row, index, count, change, order }: Props) {
  const { t } = useTranslation();
  return (
    <div className={styles.fields}>
      <label>
        {t('logPipelines.name')}
        <Input
          required
          data-testid="pipeline-name"
          maxLength={100}
          value={row.name}
          onChange={e => change({ ...row, name: e.target.value })}
        />
      </label>
      <label>
        {t('logPipelines.query')}
        <Input
          required
          data-testid="pipeline-query"
          maxLength={1024}
          value={row.query}
          onChange={e => change({ ...row, query: e.target.value })}
        />
      </label>
      <label className={styles.toggle}>
        <input
          type="checkbox"
          data-testid="pipeline-enabled"
          checked={row.enabled}
          onChange={e => change({ ...row, enabled: e.target.checked })}
        />
        {t('logPipelines.enabled')}
      </label>
      <OrderActions kind="pipeline" index={index} count={count} change={order} />
    </div>
  );
}

export function PipelineFields(props: Props) {
  const { row, index, change } = props;
  const { t } = useTranslation();
  const setProcessor = (key: string, value: Processor) =>
    change({
      ...row,
      processors: row.processors.map(item => (item.key === key ? { key, value } : item))
    });
  return (
    <fieldset data-testid="pipeline-row" className={styles.pipeline}>
      <legend>{t('logPipelines.pipelineN', { n: index + 1 })}</legend>
      <PipelineProperties {...props} />
      {row.processors.map((item, i) => (
        <ProcessorFields
          key={item.key}
          value={item.value}
          index={i}
          count={row.processors.length}
          change={v => setProcessor(item.key, v)}
          order={action => change({ ...row, processors: reorder(row.processors, i, action) })}
        />
      ))}
      <Button
        data-testid="processor-add"

        disabled={row.processors.length >= 20}
        onClick={() => change({ ...row, processors: [...row.processors, draftProcessor()] })}
      >
        {t('logPipelines.addProcessor')}
      </Button>
    </fieldset>
  );
}
