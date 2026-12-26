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

import { CloseOutlined } from '@ant-design/icons';
import { Button, Input } from 'antd';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { readMetricMatchers, removeMetricMatcher, type MetricLiteralMatcher } from '../model/metric-label-matchers';
import styles from './metric-matcher-rows.module.css';

type Props = { raw: string; label: string; locked?: readonly string[] | undefined; change: (value: string) => void };

export function MetricFilterExpression({ raw, label, locked = [], change }: Props) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const { rootRef, restoreRef } = useMatcherFocus(raw, editing);
  const originRef = useRef(0);
  const matchers = readMetricMatchers(raw);
  const tokens = !editing && Boolean(matchers?.length);
  const remove = (index: number) => {
    const next = removeMetricMatcher(raw, index, locked);
    if (next === undefined) return;
    restoreRef.current = index;
    change(next);
  };
  return (
    <div className={styles.expression} ref={rootRef} data-metric-matchers={tokens || undefined}>
      {tokens && matchers ? (
        matchers.map((matcher, index) => (
          <MatcherToken
            key={matcher.field + ':' + index}
            matcher={matcher}
            locked={locked.includes(matcher.field)}
            edit={() => {
              originRef.current = index;
              setEditing(true);
            }}
            remove={() => remove(index)}
          />
        ))
      ) : (
        <Input
          aria-label={label}
          title={raw || undefined}
          placeholder={t('explore.metricComposition.filterPlaceholder')}
          value={raw}
          autoFocus={editing}
          onFocus={() => setEditing(true)}
          onChange={event => change(event.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={event => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing && matchers?.length) {
              event.preventDefault();
              event.stopPropagation();
              restoreRef.current = originRef.current;
              setEditing(false);
            }
          }}
        />
      )}
    </div>
  );
}

function useMatcherFocus(raw: string, editing: boolean) {
  const rootRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<number>();
  useLayoutEffect(() => {
    if (restoreRef.current === undefined || !rootRef.current) return;
    const buttons = rootRef.current.querySelectorAll<HTMLButtonElement>('[data-matcher-edit]');
    const next = buttons[Math.min(restoreRef.current, buttons.length - 1)] ?? rootRef.current.querySelector('input');
    restoreRef.current = undefined;
    next?.focus({ preventScroll: true });
  }, [editing, raw]);
  return { rootRef, restoreRef };
}

function MatcherToken({
  matcher,
  locked,
  edit,
  remove
}: {
  matcher: MetricLiteralMatcher;
  locked: boolean;
  edit: () => void;
  remove: () => void;
}) {
  const { t } = useTranslation();
  const { field, operator, value } = matcher;
  const text = field + operator + (/^[\w./:-]+$/u.test(value) ? value : JSON.stringify(value));
  const removal = t('explore.metricComposition.removeMatcher', { field });
  return (
    <span className={styles.token}>
      <Button
        type="text"
        size="small"
        data-matcher-edit
        aria-label={`${t('common.edit')} ${text}`}
        title={text}
        onClick={edit}
      >
        {text}
      </Button>
      <Button
        type="text"
        size="small"
        icon={<CloseOutlined aria-hidden />}
        aria-label={removal}
        title={locked ? t('explore.metricComposition.matcherLocked') : removal}
        disabled={locked}
        onClick={remove}
      />
    </span>
  );
}
