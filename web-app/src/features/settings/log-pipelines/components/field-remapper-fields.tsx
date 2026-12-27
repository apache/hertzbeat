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
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { idFormats, isIdRemapper, type FieldRemapper, type IdFormat, type UrlParser } from '../model/log-pipeline';
import styles from './log-pipelines.module.css';

export function FieldRemapperFields({
  value,
  change
}: {
  value: FieldRemapper | UrlParser;
  change: (next: FieldRemapper | UrlParser) => void;
}) {
  const { t } = useTranslation();
  const hintId = useId();
  return (
    <>
      <label>
        {t('logPipelines.fallbackInput')}
        <Input
          key={value.type}
          data-testid="processor-fallback-sources"
          defaultValue={value.fallbackSources?.join(', ') ?? ''}
          onChange={event => {
            const sources = event.target.value
              .split(',')
              .map(source => source.trim())
              .filter(Boolean);
            change({ ...value, fallbackSources: sources.length ? sources : undefined });
          }}
        />
      </label>
      {isIdRemapper(value) && (
        <>
          <label>
            {t('logPipelines.idFormat')}
            <select
              data-testid="processor-id-format"
              aria-describedby={hintId}
              value={value.format ?? 'auto'}
              onChange={event => change({ ...value, format: event.target.value as IdFormat })}
            >
              {idFormats.map(format => (
                <option key={format} value={format}>
                  {t('logPipelines.idFormats.' + format)}
                </option>
              ))}
            </select>
          </label>
          <small id={hintId} className={styles.encodingHint}>
            {t('logPipelines.idFormatHint')}
          </small>
        </>
      )}
    </>
  );
}
