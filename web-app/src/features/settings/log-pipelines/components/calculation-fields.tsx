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
import type { CalculatedProcessor } from '../model/log-pipeline';
import { applyTextAreaEdit } from '../model/textarea-edit';
import styles from './log-pipelines.module.css';

export function CalculationFields({
  value,
  change
}: {
  value: CalculatedProcessor;
  change: (value: CalculatedProcessor) => void;
}) {
  const { t } = useTranslation();
  const numeric = value.type === 'arithmetic';
  const stored = numeric ? value.expression : value.template;
  const displayed = stored.replace(/\r\n?/g, '\n');
  const maxLength = (numeric ? 1024 : 2048) - (stored.length - displayed.length);
  return (
    <>
      <label>
        {t(numeric ? 'logPipelines.expression' : 'logPipelines.template')}
        <Input.TextArea
          required
          data-testid="processor-calculation"
          autoSize={{ minRows: 1, maxRows: 4 }}
          spellCheck={false}
          maxLength={maxLength}
          value={displayed}
          placeholder={numeric ? '(end-time - start-time) / 1000' : '%{order.id} · %{http.status_code}'}
          onChange={event => {
            const text = applyTextAreaEdit(stored, displayed, event.currentTarget);
            change(numeric ? { ...value, expression: text } : { ...value, template: text });
          }}
        />
      </label>
      <div className={styles.flags}>
        <label>
          <input
            type="checkbox"
            data-testid="processor-replace-missing"
            checked={value.replaceMissing}
            onChange={e => change({ ...value, replaceMissing: e.target.checked })}
          />
          {t(numeric ? 'logPipelines.missingZero' : 'logPipelines.missingEmpty')}
        </label>
      </div>
    </>
  );
}
