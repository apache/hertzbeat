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

import { UpOutlined } from '@ant-design/icons';
import { Button, Tag } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MonitorListRow } from '../model/monitor-list-snapshot';
import styles from './monitor-list-table.module.css';

export function MonitorLabels({ row }: { row: MonitorListRow }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const entries = Object.entries(row.labels ?? {}).sort(([left], [right]) => left.localeCompare(right));
  if (!entries.length) return null;
  const collapsible = entries.length > 2;
  const visible = collapsible && !expanded ? entries.slice(0, 1) : entries;
  return (
    <div className={styles.rowLabels}>
      {visible.map(([key, value]) => (
        <Tag key={key}>{`${key}:${value}`}</Tag>
      ))}
      {collapsible && (
        <Button
          size="small"
          type="text"
          aria-expanded={expanded}
          aria-label={t(expanded ? 'monitor.collapseLabels' : 'monitor.showLabels', { name: row.name })}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <UpOutlined aria-hidden /> : `+${entries.length - 1}`}
        </Button>
      )}
    </div>
  );
}
