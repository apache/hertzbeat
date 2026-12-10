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
import { useTranslation } from 'react-i18next';
import type { RecordingAuthentication } from '../model/recording-authentication';
import styles from './recording-authentication-actions.module.css';

export function RecordingAuthenticationActions({ authentication }: { authentication: RecordingAuthentication }) {
  const { t } = useTranslation();
  if (!authentication.actions?.length) return null;
  return (
    <div className={styles.actions}>
      <ol aria-label={t('inspection.recorder.authentication.actions.title')}>
        {authentication.actions.map((action, index) => (
          <li key={`${index}:${action}`}>{t(`inspection.recorder.authentication.actions.${action}`)}</li>
        ))}
      </ol>
      <p>{t('inspection.recorder.authentication.actions.explanation')}</p>
    </div>
  );
}
