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

import { Button, Flex, Input } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { referenceTableName } from '@/shared/query-context/metric-reference-join';
import styles from './explore-metric-plan-editor.module.css';

type Props = {
  original: { name: string; primaryKey: string } | undefined;
  busy: boolean;
  error: string | undefined;
  cancel: () => void;
  save: (name: string, primaryKey: string, file: File) => void;
};

export function MetricReferenceImport({ original, busy, error, cancel, save }: Props) {
  const { t } = useTranslation();
  const [name, setName] = useState(original?.name ?? '');
  const [primary, setPrimary] = useState(original?.primaryKey ?? '');
  const [file, setFile] = useState<File>();
  const [tooLarge, setTooLarge] = useState(false);
  function submit() {
    if (!file || busy) return;
    const oversized = file.size > 8 * 1024 * 1024;
    setTooLarge(oversized);
    if (!oversized) save(name, primary, file);
  }
  const failure = tooLarge ? 'tooLarge' : error;
  return (
    <section aria-label={t('explore.referenceTables.importCsv')}>
      <Flex vertical gap="middle">
        <div className={styles.options}>
          <label>
            <span>{t('explore.referenceTables.tableName')}</span>
            <Input
              autoFocus={!original}
              value={name}
              disabled={busy || Boolean(original)}
              onChange={event => setName(event.target.value)}
            />
          </label>
          <label>
            <span>{t('explore.referenceTables.primaryKey')}</span>
            <Input
              autoFocus={Boolean(original)}
              value={primary}
              disabled={busy}
              onChange={event => setPrimary(event.target.value)}
            />
          </label>
          <FileField busy={busy} setFile={setFile} />
        </div>
        {failure && <p role="alert">{t('explore.referenceTables.' + failure)}</p>}
        <Flex gap="small" justify="end" wrap>
          <Button disabled={busy} onClick={cancel}>
            {t('common.cancel')}
          </Button>
          <Button
            type="primary"
            loading={busy}
            disabled={!file || !primary || !referenceTableName.safeParse(name).success}
            onClick={submit}
          >
            {t('explore.referenceTables.importCsv')}
          </Button>
        </Flex>
      </Flex>
    </section>
  );
}

function FileField({ busy, setFile }: { busy: boolean; setFile: (file: File | undefined) => void }) {
  const { t } = useTranslation();
  return (
    <label>
      <span>{t('explore.referenceTables.file')}</span>
      <input type="file" accept=".csv,text/csv" disabled={busy} onChange={event => setFile(event.target.files?.[0])} />
    </label>
  );
}
