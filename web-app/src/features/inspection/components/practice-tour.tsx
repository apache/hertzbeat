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
import { Button, type TourProps } from 'antd';
import { lazy, Suspense, useCallback, useId, useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './practice-recording-guide.module.css';
import { coveredByPopup, usePracticeTourTarget } from './use-practice-tour-target';

const Tour = lazy(() => import('antd/es/tour/index.js'));

type Props = {
  step: string;
  phase: number;
  description: string;
  anchor?: string;
  placement?: TourProps['placement'];
};

const preference = 'inspection.practice.tour.hidden';
let hiddenForVisit = false;
function readPreference() {
  try {
    return localStorage.getItem(preference) === '1';
  } catch {
    return hiddenForVisit;
  }
}

export function PracticeTour({ anchor, ...props }: Props) {
  const { marker, target, position } = usePracticeTourTarget(anchor ?? props.step);
  return (
    <>
      <span ref={marker} hidden />
      {target && <TargetTour key={props.step} {...props} target={target} position={position} />}
    </>
  );
}

function useTourPreference(target: HTMLElement) {
  const [hidden, setHidden] = useState(readPreference);
  const toggle = useCallback(
    (value: boolean) => {
      hiddenForVisit = value;
      try {
        if (value) localStorage.setItem(preference, '1');
        else localStorage.removeItem(preference);
      } catch {
        // The preference still applies for this visit when storage is unavailable.
      }
      setHidden(value);
      target.focus({ preventScroll: true });
    },
    [target]
  );
  return { hidden, toggle };
}

// The description mounts in the native panel, after its lazy module and target are ready.
function TourInstruction({
  id,
  target,
  step,
  description,
  dismiss
}: Pick<Props, 'step' | 'description'> & {
  id: string;
  target: HTMLElement;
  dismiss: () => void;
}) {
  useLayoutEffect(() => {
    const descriptionIds = () => (target.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    const linkInstruction = () => {
      const ids = descriptionIds();
      if (!ids.includes(id)) target.setAttribute('aria-describedby', [...ids, id].join(' '));
    };
    target.setAttribute('data-practice-tour-active', step);
    linkInstruction();
    // Ant Form replaces the field's description IDs when validation changes.
    const helpChanges = new MutationObserver(linkInstruction);
    helpChanges.observe(target, { attributeFilter: ['aria-describedby'] });
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || coveredByPopup(target)) return;
      if (event.target instanceof Element && event.target.matches('[data-tour-anchor="website"]')) return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    };
    document.addEventListener('keydown', escape, true);
    return () => {
      helpChanges.disconnect();
      document.removeEventListener('keydown', escape, true);
      target.removeAttribute('data-practice-tour-active');
      const remaining = descriptionIds().filter(token => token !== id);
      if (remaining.length) target.setAttribute('aria-describedby', remaining.join(' '));
      else target.removeAttribute('aria-describedby');
    };
  }, [target, step, id, dismiss]);
  return (
    <span id={id} data-practice-tour={step} role="status">
      {description}
    </span>
  );
}

function TargetTour({
  step,
  phase,
  description,
  placement = 'right',
  target,
  position
}: Props & { target: HTMLElement; position: string | null }) {
  const { t } = useTranslation();
  const id = useId();
  const { hidden, toggle } = useTourPreference(target);
  const dismiss = useCallback(() => toggle(true), [toggle]);
  if (hidden)
    return (
      <Button size="small" type="link" onClick={() => toggle(false)}>
        {t('inspection.recorder.tips.reopen')}
      </Button>
    );
  if (position === null) return null;
  const steps = [0, 1, 2, 3].map(index => ({
    title: `${index + 1} / 4 · ${t('inspection.practice.steps.' + index)}`,
    ...(index === phase && {
      target,
      description: <TourInstruction id={id} target={target} step={step} description={description} dismiss={dismiss} />
    }),
    scrollIntoViewOptions: { block: 'nearest', inline: 'nearest' } as const
  }));
  return (
    <Suspense fallback={null}>
      <Tour
        key={position}
        open
        type="primary"
        mask={false}
        arrow={{ pointAtCenter: true }}
        current={phase}
        steps={steps}
        placement={placement}
        rootClassName={styles.tour ?? ''}
        actionsRender={() => null}
        closable={{ 'aria-label': t('inspection.recorder.tips.skip') }}
        onClose={dismiss}
        getPopupContainer={() => target.closest<HTMLElement>('.ant-modal-content') ?? document.body}
      />
    </Suspense>
  );
}
