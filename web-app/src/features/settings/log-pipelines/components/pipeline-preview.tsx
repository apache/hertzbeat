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
import type { PipelinePreview as Preview } from '../model/log-pipeline';
import styles from './log-pipelines.module.css';

type Props = {
  sample: string;
  setSample: (sample: string) => void;
  run: () => void;
  pending: boolean;
  result: Preview | undefined;
  error: string | undefined;
};
export function PipelinePreview({ sample, setSample, run, pending, result, error }: Props) {
  const { t } = useTranslation();
  return (
    <section className={styles.preview}>
      <label>
        {t('logPipelines.sample')}
        <Input.TextArea
          data-testid="pipeline-sample"
          spellCheck={false}
          rows={4}
          value={sample}
          onChange={e => setSample(e.target.value)}
        />
      </label>
      <Button data-testid="pipeline-preview" loading={pending} disabled={!sample.trim() || pending} onClick={run}>
        {t('logPipelines.preview')}
      </Button>
      {error && <p role="alert">{t(error)}</p>}
      {result && (
        <>
          <div className={styles.scroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t('logPipelines.name')}</th>
                  <th>{t('logPipelines.state')}</th>
                  <th>{t('logPipelines.matched')}</th>
                  <th>{t('logPipelines.changed')}</th>
                </tr>
              </thead>
              <tbody>
                {result.steps.map(step => (
                  <tr data-testid="pipeline-step" key={step.name}>
                    <td>{step.name}</td>
                    <td>{t(step.enabled ? 'logPipelines.enabled' : 'logPipelines.disabled')}</td>
                    <td>{step.matched}</td>
                    <td>{step.changed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>{t('logPipelines.output')}</h3>
          <pre className={styles.output} data-testid="pipeline-output">
            {result.output}
          </pre>
        </>
      )}
    </section>
  );
}
