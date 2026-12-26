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

import { useId } from 'react';
import { Button, Select, Space, Typography } from 'antd';
import type { TFunction } from 'i18next';
import type { TelemetrySource } from '../model/explore-source';
import styles from './explore-source-selector.module.css';

type Props = {
  source: string;
  selfAccessible: boolean;
  state: string;
  t: TFunction;
  onChange: (source: TelemetrySource) => void;
  retry: () => void;
};

export function ExploreSourceSelector({ source, selfAccessible, state, t, onChange, retry }: Props) {
  const descriptionId = useId();
  const { message, optionHint } = sourceMessages(source, state, t);
  return (
    <>
      <Space wrap data-telemetry-source={source}>
        <Typography.Text>{t('exploreSource.label')}</Typography.Text>
        <Select<TelemetrySource>
          aria-label={t('exploreSource.label')}
          aria-describedby={optionHint ? descriptionId : undefined}
          popupMatchSelectWidth={!optionHint}
          popupRender={menu => (
            <>
              {menu}
              {optionHint && (
                <span role="status" className={styles.optionHint}>
                  {optionHint}
                </span>
              )}
            </>
          )}
          value={source === 'self' || source === 'external' ? source : null}
          placeholder={t('exploreSource.invalid')}
          onChange={onChange}
          options={[
            { value: 'external', label: t('exploreSource.external') },
            { value: 'self', label: t('exploreSource.self'), disabled: !selfAccessible }
          ]}
        />
        {source === 'self' && state !== 'ready' && <Button onClick={retry}>{t('common.retry')}</Button>}
      </Space>
      {optionHint && (
        <span id={descriptionId} hidden>
          {optionHint}
        </span>
      )}
      {message && (
        <Typography.Text
          className={styles.hint ?? ''}
          role="status"
          data-telemetry-source-hint
          {...(message === 'selfHint' ? { title: t('exploreSource.selfDetails') } : {})}
        >
          {t(`exploreSource.${message}`)}
        </Typography.Text>
      )}
    </>
  );
}

function sourceMessages(source: string, state: string, t: TFunction) {
  // An update about the unselected source must not shift an interactive query toolbar.
  if (source === 'external') {
    return state === 'ready' || state === 'loading' ? {} : { optionHint: t(`exploreSource.${state}`) };
  }
  if (source !== 'self') return { message: 'invalid' };
  return { message: state === 'ready' ? 'selfHint' : state };
}
