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

import { FilterOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import type { TFunction } from 'i18next';
import { useId, useRef, useState } from 'react';

import { DisclosureContent } from '@/shared/disclosure/disclosure-content';
import type { ExploreQuery } from '../model/explore-model';
import type { ExploreSubmissionViewModel } from '../model/explore-submission-model';
import { ExploreGuidedFilters } from './explore-advanced-filters';
import { VisibilityFilters } from './explore-log-scope-fields';
import styles from './explore-log-scope-disclosure.module.css';

export function useLogScopeDisclosure(query: ExploreQuery, submission: ExploreSubmissionViewModel, t: TFunction) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const { draft, errors, updateField } = submission;
  if (query.signal !== 'logs' || query.logRecordUid || draft.signal !== 'logs') return;
  const label = t('explore.addFilters');
  return {
    editingScope: open ? draft : undefined,
    trigger: (
      <Button
        ref={trigger}
        className={styles.trigger ?? ''}
        icon={<FilterOutlined aria-hidden />}
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={id}
        data-log-command-skip-submit
        onClick={() => setOpen(value => !value)}
      >
        <span className={styles.label}>{label}</span>
      </Button>
    ),
    fields: (
      <DisclosureContent
        open={open}
        id={id}
        data-log-command-skip-submit
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }}
      >
        <div className={styles.fields}>
          <ExploreGuidedFilters {...{ draft, errors, updateField, t }} />
          <VisibilityFilters compact {...{ draft, updateField, t }} />
        </div>
      </DisclosureContent>
    )
  };
}
