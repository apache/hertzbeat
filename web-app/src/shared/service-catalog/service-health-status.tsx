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

import { Badge, Button, Popover, Space, theme } from 'antd';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTime } from '@/shared/time';
import { runtimeHealthLabel, runtimeHealthToken } from './runtime-health';
import { serviceProfileHealth, type ServiceProfile } from './service-profile';
import styles from './service-health-status.module.css';

type Evaluation = Pick<ServiceProfile, 'health' | 'healthSource'> & { evaluatedAt: number | string | null | undefined };

function evaluationTime(value: Evaluation['evaluatedAt'], timeZone: string) {
  if (value == null) return;
  // Offsetless catalog timestamps are server-local. Do not reinterpret them in the browser's zone.
  if (typeof value === 'string' && !/(?:Z|[+-]\d{2}:?\d{2})$/iu.test(value)) return value;
  const instant = new Date(value).getTime();
  return Number.isFinite(instant) ? formatShortLocalTime(instant, { date: true, year: true, timeZone }) : undefined;
}

type HealthStatusProps = {
  evidence: Evaluation | null | undefined;
  timeZone?: string | undefined;
  children?: ReactNode;
};

export function ServiceHealthStatus({ evidence, timeZone = 'UTC', children }: HealthStatusProps) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const health = serviceProfileHealth(evidence);
  const label = runtimeHealthLabel(t, health);
  const detail = evidence?.healthSource
    ? [t('serviceMap.' + evidence.healthSource), evaluationTime(evidence.evaluatedAt, timeZone)]
        .filter(Boolean)
        .join(' · ')
    : t('services.noHealthEvidence');
  return (
    <Popover
      open={open}
      trigger="click"
      onOpenChange={setOpen}
      afterOpenChange={visible => {
        if (visible)
          (panel.current?.querySelector<HTMLElement>('a,button') ?? panel.current)?.focus({ preventScroll: true });
      }}
      content={
        <div
          ref={panel}
          className={styles.explanation}
          tabIndex={-1}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setOpen(false);
              trigger.current?.focus();
            }
          }}
        >
          <Space direction="vertical" size="small">
            <span>{detail}</span>
            {children}
          </Space>
        </div>
      }
    >
      <Button
        ref={trigger}
        type="text"
        size="small"
        aria-expanded={open}
        aria-label={label + ' · ' + detail}
        icon={<Badge aria-hidden color={token[runtimeHealthToken(health)]} />}
      >
        {label}
      </Button>
    </Popover>
  );
}
