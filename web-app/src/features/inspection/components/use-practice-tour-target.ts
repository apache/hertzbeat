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
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

const tourPortals = '.ant-tour, .ant-tour-mask, .ant-tour-target-placeholder';

function insideTour(node: Node) {
  const element = node instanceof Element ? node : node.parentElement;
  return element?.closest(tourPortals);
}

function pageChanged(change: MutationRecord) {
  if (insideTour(change.target)) return false;
  return change.type !== 'childList' || [...change.addedNodes, ...change.removedNodes].some(node => !insideTour(node));
}

export function coveredByPopup(target: HTMLElement) {
  const modal = target.closest('.ant-modal-wrap');
  if (
    !modal &&
    Array.from(document.querySelectorAll<HTMLElement>('.ant-modal-wrap')).some(wrap => wrap.style.display !== 'none')
  )
    return true;
  return Boolean(
    document.querySelector(
      '.ant-select-open, .ant-dropdown:not(.ant-dropdown-hidden), .ant-popover:not(.ant-popover-hidden)'
    )
  );
}

// Resolve within the owning form, dialog or recorder. A target can arrive after the frame image loads.
export function usePracticeTourTarget(anchor: string) {
  const marker = useRef<HTMLSpanElement>(null);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const { position, schedule } = useAnchorPosition(target);
  useLayoutEffect(() => {
    const scope =
      marker.current?.closest('[role="dialog"], [data-recording-workspace], form') ?? marker.current?.parentElement;
    if (!scope) return;
    const locate = () => {
      const node = scope.querySelector<HTMLElement>(
        `[data-practice-action="${anchor}"], [data-practice-field="${anchor}"], [data-tour-anchor="${anchor}"]`
      );
      const usable = node && !node.matches(':disabled, [readonly], .ant-btn-loading, .ant-select-disabled');
      setTarget(usable && !coveredByPopup(node) ? node : null);
    };
    locate();
    const observer = new MutationObserver(records => {
      const changes = records.filter(pageChanged);
      if (!changes.length) return;
      locate();
      if (changes.some(change => scope.contains(change.target))) schedule();
    });
    observer.observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'readonly', 'aria-expanded', 'class', 'hidden', 'style']
    });
    return () => observer.disconnect();
  }, [anchor, schedule]);
  return { marker, target, position };
}

// rc-tour measures a fixed placeholder. A sibling can move the target without scrolling or resizing it.
function useAnchorPosition(target: HTMLElement | null) {
  const [position, setPosition] = useState<string | null>('');
  const frame = useRef(0);
  const schedule = useCallback(() => {
    if (!target || frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const { left, right, top, bottom } = target.getBoundingClientRect();
      const inView = left >= 0 && top >= 0 && right <= window.innerWidth && bottom <= window.innerHeight;
      setPosition(inView ? [left, right, top, bottom].join(',') : null);
    });
  }, [target]);
  useLayoutEffect(() => {
    if (!target) return;
    schedule();
    document.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    document.addEventListener('animationend', schedule, true);
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    observer?.observe(target);
    if (target.parentElement) observer?.observe(target.parentElement);
    return () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      observer?.disconnect();
      document.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('animationend', schedule, true);
    };
  }, [target, schedule]);
  return { position, schedule };
}
