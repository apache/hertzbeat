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
import type { ReactNode } from 'react';
import { ExploreCompactTimeControl } from './explore-compact-time-control';
import type { ExploreTimeControlProps } from './explore-time-control-contract';
import { ExploreAutoRefresh } from './explore-auto-refresh';
import styles from './explore-signal-time-toolbar.module.css';
export function ExploreSignalTimeToolbar(
  props: ExploreTimeControlProps & {
    refresh: () => Promise<void>;
    mode?: ReactNode;
    capability?: 'polling' | 'log_history' | 'log_stream';
  }
) {
  const { query, time, t, mode, refresh } = props;
  const live = props.capability === 'log_stream';
  return (
    <div className={styles.toolbar} data-signal-time-toolbar>
      {!live && (
        <ExploreCompactTimeControl {...props}>
          {(props.capability ?? 'polling') === 'polling' && <ExploreAutoRefresh query={query} time={time} t={t} />}
        </ExploreCompactTimeControl>
      )}
      <div className={styles.actions}>
        {mode}
        <Button
          disabled={Boolean(live)}
          {...(live ? { title: t('explore.liveFlow.incomingHint') } : {})}
          autoInsertSpace={false}
          onClick={() => void refresh()}
        >
          {t('common.refresh')}
        </Button>
      </div>
    </div>
  );
}
