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

import { useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import styles from './disclosure-content.module.css';

type Props = Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
  open: boolean;
  keepMounted?: boolean;
  measureContent?: boolean;
  children: ReactNode | (() => ReactNode);
};

export function DisclosureContent({ open, keepMounted, measureContent, children, className, ...props }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const measured = measureContent && typeof ResizeObserver !== 'undefined';
  useLayoutEffect(() => {
    const owner = frame.current;
    const body = content.current;
    if (!measured || !open || !owner || !body) return;
    // Keep the last height when a different facet replaces these query results.
    const property = '--hb-disclosure-height';
    let pending: number | undefined;
    const measure = () => {
      pending = undefined;
      const height = body.offsetHeight + 'px';
      if (owner.style.getPropertyValue(property) !== height) owner.style.setProperty(property, height);
    };
    measure();
    // Changing an ancestor during resize delivery can invalidate another observer in the same frame.
    const observer = new ResizeObserver(() => {
      pending ??= requestAnimationFrame(measure);
    });
    observer.observe(body);
    return () => {
      observer.disconnect();
      if (pending !== undefined) cancelAnimationFrame(pending);
    };
  }, [measured, open]);
  const [retained, setRetained] = useState(open);
  if (open && !keepMounted && !retained) setRetained(true);
  useLayoutEffect(() => {
    if (open || keepMounted || !retained) return;
    const transitions = frame.current?.getAnimations?.() ?? [];
    // A new open state can reverse the transition before the old close finishes.
    let closing = true;
    async function releaseAfterClose() {
      await Promise.allSettled(transitions.map(transition => transition.finished));
      if (closing) setRetained(false);
    }
    void releaseAfterClose();
    return () => {
      closing = false;
    };
  }, [open, retained, keepMounted]);

  return (
    <div
      {...props}
      ref={frame}
      className={[styles.frame, className].filter(Boolean).join(' ')}
      data-open={open}
      data-measured={measured || undefined}
      aria-hidden={!open}
      inert={open ? undefined : ''}
    >
      <div className={styles.clip} ref={content}>
        {(keepMounted || retained) && (typeof children === 'function' ? children() : children)}
      </div>
    </div>
  );
}
