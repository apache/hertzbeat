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

import type { ReactNode } from 'react';
import { LogFacetVisibilityButton } from './explore-log-facet-visibility';
import styles from './signal-result-frame.module.css';

export function LogGroupToolbar({ children, actions }: { children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className={styles.groupToolbar} data-signal-result-toolbar>
      <LogFacetVisibilityButton />
      {children && (
        <div className={styles.groupSummary} data-signal-result-summary>
          {children}
        </div>
      )}
      {actions}
    </header>
  );
}
