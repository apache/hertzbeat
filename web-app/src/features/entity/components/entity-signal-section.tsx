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

import styles from './entity-signal-view.module.css';

export function EntitySignalSection({
  title,
  summary,
  action,
  compact,
  children
}: {
  title: string;
  summary?: React.ReactNode;
  action?: (() => void) | undefined;
  compact?: boolean | undefined;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section aria-label={title} className={`${styles.signalSection} ${compact ? styles.compactSection : ''}`}>
      <header className={styles.sectionHeader}>
        <h2>{title}</h2>
        {summary}
        {action ? <Button onClick={action}>{t('entity.signals.openExplore')}</Button> : null}
      </header>
      {children}
    </section>
  );
}
