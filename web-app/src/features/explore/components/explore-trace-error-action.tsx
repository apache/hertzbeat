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

import { AimOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { spanWithErrorEvidence } from '../model/explore-error-evidence';
import styles from './explore-investigation-trace.module.css';

export function TraceErrorAction(props: {
  spans: Parameters<typeof spanWithErrorEvidence>[0];
  onSelect: (spanId: string, trigger: HTMLElement) => void;
}) {
  const { t } = useTranslation();
  const error = useMemo(() => spanWithErrorEvidence(props.spans), [props.spans]);
  if (!error) return null;
  const label = t('exploreInvestigation.trace.inspectError', {
    span: error.spanName ?? t('explore.perses.traceTable.unnamedSpan')
  });
  return (
    <Button
      className={styles.errorAction ?? ''}
      data-hb-action="diagnostic"
      icon={<AimOutlined aria-hidden />}
      title={label}
      onClick={event => props.onSelect(error.spanId, event.currentTarget)}
    >
      <span>{label}</span>
    </Button>
  );
}
