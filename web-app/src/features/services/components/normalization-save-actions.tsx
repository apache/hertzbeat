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

import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import styles from './normalization-rules.module.css';

function focusResult(result: HTMLSpanElement | null) {
  if (document.activeElement === document.body) result?.focus({ preventScroll: true });
}

export function NormalizationSaveActions({
  saved,
  busy,
  blocked,
  failure,
  conflicted,
  reload,
  close,
  save
}: {
  saved: boolean;
  busy: boolean;
  blocked: boolean;
  failure: string | undefined;
  conflicted: boolean;
  reload: () => void;
  close: () => void;
  save: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.commands}>
      {saved && (
        <span role="status" tabIndex={-1} ref={focusResult}>
          {t('otlpNormalization.saved')}
        </span>
      )}
      {failure && (
        <span role="alert" tabIndex={-1} ref={focusResult}>
          {t('otlpNormalization.' + failure)}
        </span>
      )}
      {conflicted && <Button onClick={reload}>{t('otlpNormalization.reload')}</Button>}
      <Button disabled={busy} onClick={close}>
        {t('common.close')}
      </Button>
      <Button type="primary" loading={busy} disabled={blocked} onClick={save}>
        {t('common.save')}
      </Button>
    </div>
  );
}
