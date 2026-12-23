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
import type { useEvidenceCopy } from './explore-evidence-copy';
import styles from './explore-log-inspector.module.css';

const copyStatusKeys = {
  copied: 'explore.perses.logCopied',
  failed: 'explore.perses.logCopyFailed'
} as const;

export function LogCopyStatus({ status, sequence }: Pick<ReturnType<typeof useEvidenceCopy>, 'status' | 'sequence'>) {
  const { t } = useTranslation();
  return (
    <span
      key={sequence}
      className={styles.liveStatus}
      role="status"
      aria-label={t('explore.perses.copyStatus')}
      aria-live="polite"
      aria-atomic="true"
    >
      {status === 'idle' ? '' : t(copyStatusKeys[status])}
    </span>
  );
}
