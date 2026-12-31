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

import { Button, Checkbox, Typography } from 'antd';
import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { fileTargets, guideSections, instructionKey } from '../model/instrumentation-instructions';
import { launchAdvice } from '../model/instrumentation-launch';
import type { DetectionResponse, GuideBlock } from '../model/instrumentation-v2-contract';
import { GenerateTraffic } from './instrumentation-traffic';
import { TaskLinks } from './instrumentation-guide-contents';
import { GuideRequirements } from './instrumentation-guide-requirements';
import { InstructionBlock } from './instrumentation-guide-step';
import styles from './instrumentation-guide.module.css';
import steps from './instrumentation-instructions.module.css';

type GuideProps = ComponentProps<typeof GuideRequirements> & {
  onCopy: (block: GuideBlock) => Promise<void>;
  onCheck?: (() => void) | undefined;
  onBegin?: (() => void) | undefined;
  locked?: boolean | undefined;
  active?: boolean;
  failed?: boolean;
  response?: DetectionResponse | undefined;
};

export function InstrumentationGuideBlocks(props: GuideProps) {
  const { t } = useTranslation();
  const { guide } = props;
  const id = useId();
  const [fromApplication, setFromApplication] = useState(false);
  const plan = guideSections(guide, props.parameters, fromApplication);
  const { groups, tasks, selected, navigation } = plan;
  const offset = selected ? 1 : 0;
  return (
    <section
      className={styles.guide}
      aria-labelledby="instrumentation-guide-title"
      data-instructions={instructionKey(guide)}
    >
      <Typography.Title id="instrumentation-guide-title" level={2}>
        {t('instrumentation.v2.installTitle')}
      </Typography.Title>
      <TaskLinks items={navigation} prefix={id} />
      {props.locked && props.onCheck && (
        <div className={steps.saveFirst}>
          <Button type="link" onClick={props.onCheck}>
            {t('instrumentation.instructions.saveFirst')}
          </Button>
        </div>
      )}
      <Preparation
        {...props}
        id={id}
        plan={plan}
        fromApplication={fromApplication}
        setFromApplication={setFromApplication}
      />
      {tasks.map((task, index) => (
        <section
          key={index}
          id={id + (index + offset)}
          tabIndex={-1}
          className={steps.task}
          data-guide-task={task.name}
        >
          <Typography.Title level={3}>{t(`instrumentation.instructions.task.${task.name}`)}</Typography.Title>
          <GuideCodes {...props} phase="prepare" blocks={task.blocks} />
        </section>
      ))}
      {!!groups.integrate.length && (
        <OptionalSteps name="integrate">
          <GuideCodes {...props} phase="integrate" blocks={groups.integrate} />
        </OptionalSteps>
      )}
      <SendTask {...props} plan={plan} id={id + (navigation.length - 1)} />
      {!!groups.cleanup.length && (
        <OptionalSteps name="cleanup">
          <GuideCodes {...props} phase="cleanup" blocks={groups.cleanup} />
        </OptionalSteps>
      )}
    </section>
  );
}

function SendTask({ plan, id, ...props }: GuideProps & { plan: ReturnType<typeof guideSections>; id: string }) {
  const { t } = useTranslation();
  const { selected, groups } = plan;
  const script = props.environment === 'vm' && !selected && groups.script.length > 0;
  return (
    <section tabIndex={-1} className={steps.task} id={id} data-guide-task="send">
      <Typography.Title level={3}>{t('instrumentation.instructions.sending')}</Typography.Title>
      <GenerateTraffic {...props} sample={selected} applicationLog={plan.applicationLog} />
      {script && (
        <div className={steps.intro}>
          <Typography.Text>{t('instrumentation.instructions.scriptHint')}</Typography.Text>
          <OptionalSteps name="script">
            <GuideCodes {...props} phase="send" blocks={groups.script} alternative />
            <Typography.Text type="secondary">{t('instrumentation.instructions.scriptVerify')}</Typography.Text>
          </OptionalSteps>
        </div>
      )}
      <GuideCodes {...props} phase="send" blocks={groups.send} alternative={script} />
    </section>
  );
}

function GuideCodes(props: GuideProps & { phase: string; blocks: GuideBlock[]; alternative?: boolean }) {
  const targets = fileTargets(props.guide, props.parameters);
  const source = instructionKey(props.guide);
  const launch = launchAdvice(props.guide.recipeId, source, props.parameters, props.environment);
  let position = 0;
  return (
    <div className={styles.blocks} data-phase={props.phase}>
      {props.blocks.map(block => (
        <InstructionBlock
          key={block.id}
          block={block}
          token={props.token}
          onCopy={props.onCopy}
          file={targets[block.id]}
          position={!props.alternative && block.content ? ++position : 0}
          directJar={Boolean(
            props.alternative && ['java', 'spring'].includes(source) && block.id === 'start_start_command'
          )}
          launch={launch}
        />
      ))}
    </div>
  );
}

function OptionalSteps({
  name,
  children,
  selected,
  id
}: {
  name: string;
  children: ReactNode;
  selected?: boolean;
  id?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(Boolean(selected));
  return (
    <details
      className={steps.optional}
      data-optional={name}
      {...(selected ? { 'data-guide-task': name, id, tabIndex: -1 } : {})}
      open={open}
      onToggle={event => setOpen(event.currentTarget.open)}
    >
      <summary>
        {t(selected ? 'instrumentation.instructions.task.example' : `instrumentation.instructions.${name}`)}
      </summary>
      {children}
    </details>
  );
}

function Preparation({
  id,
  plan,
  fromApplication,
  setFromApplication,
  ...props
}: GuideProps & {
  id: string;
  plan: ReturnType<typeof guideSections>;
  fromApplication: boolean;
  setFromApplication: (use: boolean) => void;
}) {
  const { t } = useTranslation();
  const { groups, selected } = plan;
  return (
    <>
      <GuideRequirements {...props} />
      {!!groups.prerequisite.length && (
        <OptionalSteps name="prerequisite">
          <p>{t('instrumentation.instructions.cppPrerequisites')}</p>
          <GuideCodes {...props} phase="prepare" blocks={groups.prerequisite} />
        </OptionalSteps>
      )}
      {plan.canSample && (
        <Checkbox checked={fromApplication} onChange={event => setFromApplication(event.target.checked)}>
          {t('instrumentation.instructions.useApplicationLog')}
        </Checkbox>
      )}
      {selected && (
        <OptionalSteps name="example" selected={selected} id={id + '0'}>
          <p>{t('instrumentation.instructions.emptyDirectory')}</p>
          <GuideCodes {...props} phase="example" blocks={groups.example} />
        </OptionalSteps>
      )}
    </>
  );
}
