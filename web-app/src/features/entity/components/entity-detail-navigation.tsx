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
import { useEffect, useRef, useState } from 'react';
import type { PropsWithChildren } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './entity-detail-navigation.module.css';
import { focusEntityDetailChapter } from './entity-detail-focus';

export type EntityDetailChapter = { id: string; label: string };

export function EntityDetailSection({ id, label, children }: PropsWithChildren<{ id: string; label: string }>) {
  return (
    <div id={id} role="group" aria-label={label} tabIndex={-1} className={styles.chapter}>
      {children}
    </div>
  );
}

export function EntityDetailNavigation({ chapters }: { chapters: readonly EntityDetailChapter[] }) {
  const { t } = useTranslation();
  const { navigation, current, activate } = useChapterNavigation(chapters);
  return (
    <nav
      ref={navigation}
      aria-label={t('entity.sections.details')}
      className={styles.navigation}
      data-entity-detail-navigation=""
    >
      {chapters.map(chapter => (
        <Button
          key={chapter.id}
          type="text"
          aria-controls={chapter.id}
          aria-current={current === chapter.id ? 'location' : undefined}
          onClick={() => activate(chapter.id)}
        >
          {t(chapter.label)}
        </Button>
      ))}
    </nav>
  );
}

function useChapterNavigation(chapters: readonly EntityDetailChapter[]) {
  const navigation = useRef<HTMLElement>(null);
  const activated = useRef<string | undefined>(undefined);
  const [current, setCurrent] = useState(chapters[0]?.id);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = (navigation.current?.getBoundingClientRect().bottom ?? 0) + 24;
      const targets = chapters.map(chapter => ({
        ...chapter,
        top: document.getElementById(chapter.id)?.getBoundingClientRect().top
      }));
      const chosen = targets.find(chapter => chapter.id === activated.current);
      // Near the document end an activated heading may remain below the reading line.
      if (chosen?.top != null && chosen.top >= line && chosen.top < window.innerHeight) return;
      activated.current = undefined;
      const above = targets.filter(chapter => chapter.top != null && chapter.top <= line);
      setCurrent(above.at(-1)?.id ?? chapters[0]?.id);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [chapters]);
  const activate = (id: string) => {
    activated.current = id;
    focusEntityDetailChapter(id);
    setCurrent(id);
  };
  return { navigation, current, activate };
}
