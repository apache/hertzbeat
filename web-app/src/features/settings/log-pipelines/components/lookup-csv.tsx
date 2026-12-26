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
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { applyTextAreaEdit } from '../model/textarea-edit';
import styles from './log-pipelines.module.css';

const limit = 100 * 1024;

function useCsvUpload(change: (next: string) => void) {
  const { t } = useTranslation();
  const [error, setError] = useState<string>();
  const upload = useRef<HTMLInputElement>(null);
  const latest = useRef(change);
  useLayoutEffect(() => {
    latest.current = change;
  }, [change]);

  async function importFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    setError(undefined);
    input.setCustomValidity('');
    if (!file) return;
    const issue = file.size > limit ? 'tooLarge' : 'loadFailed';
    if (file.size <= limit) {
      input.setCustomValidity(t('common.loading'));
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
        if (upload.current !== input || input.files?.[0] !== file) return;
        latest.current(text);
        input.setCustomValidity('');
        input.value = '';
        return;
      } catch {
        if (upload.current !== input || input.files?.[0] !== file) return;
      }
    }
    input.setCustomValidity(t('logPipelines.lookupFields.' + issue));
    setError(issue);
  }

  function reset() {
    if (upload.current) {
      upload.current.value = '';
      upload.current.setCustomValidity('');
    }
    setError(undefined);
  }
  return { upload, importFile, reset, error };
}

export function LookupCsv({ csv, change }: { csv: string; change: (next: string) => void }) {
  const { t } = useTranslation();
  const { upload, importFile, reset, error } = useCsvUpload(change);
  const displayed = csv.replace(/\r\n?/g, '\n');
  return (
    <>
      <label className={styles.lookupMapping}>
        {t('logPipelines.lookupFields.csv')}
        <Input.TextArea
          required
          data-testid="lookup-csv"
          autoSize={{ minRows: 2, maxRows: 6 }}
          value={displayed}
          spellCheck={false}
          maxLength={limit}
          onChange={e => {
            reset();
            change(applyTextAreaEdit(csv, displayed, e.currentTarget));
          }}
        />
      </label>
      <label>
        {t('logPipelines.lookupFields.file')}
        <input
          ref={upload}
          data-testid="lookup-file"
          type="file"
          accept=".csv,text/csv"
          onChange={e => void importFile(e.currentTarget)}
        />
      </label>
      {error && <span role="alert">{t('logPipelines.lookupFields.' + error)}</span>}
    </>
  );
}
