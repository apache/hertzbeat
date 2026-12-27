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

import { Input } from 'antd';
import { useTranslation } from 'react-i18next';
import type { GrokProcessor } from '../model/log-processor-types';
import styles from './log-pipelines.module.css';

type Props = { value: GrokProcessor; change: (next: GrokProcessor) => void };

export function GrokFields({ value, change }: Props) {
  const { t } = useTranslation();
  return (
    <>
      {(['matchRules', 'supportRules'] as const).map(key => {
        const required = key === 'matchRules';
        return (
          <label key={key} className={styles.grokRules}>
            {t('logPipelines.grok.' + key)}
            <Input.TextArea
              required={required}
              data-testid={required ? 'grok-match-rules' : 'grok-support-rules'}
              value={value.grok[key]}
              maxLength={8192}
              autoSize={{ minRows: 2, maxRows: 8 }}
              spellCheck={false}
              placeholder={required ? 'order %{notSpace:item} / receipt %{integer:id}' : 'orderId %{integer:id}'}
              onChange={event => change({ ...value, grok: { ...value.grok, [key]: event.target.value } })}
            />
          </label>
        );
      })}
    </>
  );
}
