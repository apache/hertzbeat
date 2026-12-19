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

import { useTranslation } from 'react-i18next';

import { INTAKE_PROFILE_KINDS, profilesForKind, type IntakeProfileKind } from '../model/intake-profile';
import { forwardingCollector } from '../model/instrumentation-setup';
import type { IntakeProfile, IntakeProfilesResponse } from '../model/instrumentation-v2-contract';
import styles from './instrumentation-destination-selector.module.css';

export function InstrumentationDestinationSelector(props: {
  profiles: IntakeProfilesResponse;
  profileId: string;
  recipeId?: string | undefined;
  sender: string;
  onProfile: (intakeProfileId: string) => void;
}) {
  const { t } = useTranslation();
  const forwarding = forwardingCollector(props.recipeId);
  const selectedProfile = props.profiles.profiles.find(profile => profile.id === props.profileId);
  return (
    <section className={styles.destinationPanel} aria-label={t('instrumentation.v2.destination')}>
      <div className={styles.destinationList}>
        {INTAKE_PROFILE_KINDS.map(kind => {
          const kindProfiles = profilesForKind(props.profiles, kind);
          if (
            forwarding &&
            kind !== 'server' &&
            selectedProfile?.kind !== kind &&
            !kindProfiles.some(p => p.availability === 'available')
          )
            return null;
          if (!kindProfiles.length) return <MissingDestination key={kind} kind={kind} sender={props.sender} />;
          const profile =
            kindProfiles.find(item => item.id === props.profileId) ??
            kindProfiles.find(item => item.availability === 'available') ??
            kindProfiles[0]!;
          return (
            <DestinationOption
              key={kind}
              profile={profile}
              sender={props.sender}
              selected={selectedProfile?.kind === kind}
              onSelect={props.onProfile}
            />
          );
        })}
      </div>
    </section>
  );
}

function DestinationOption(props: {
  profile: IntakeProfile;
  selected: boolean;
  sender: string;
  onSelect: (profileId: string) => void;
}) {
  const { t } = useTranslation();
  const available = props.profile.availability === 'available';
  return (
    <button
      type="button"
      className={`${styles.destinationOption} ${props.selected ? styles.destinationOptionSelected : ''}`}
      disabled={!available}
      aria-pressed={props.selected}
      onClick={() => {
        if (!props.selected) props.onSelect(props.profile.id);
      }}
    >
      <span className={styles.destinationRadio} aria-hidden="true">
        {props.selected && <span />}
      </span>
      <DestinationIdentity kind={props.profile.kind} sender={props.sender} available={available} />
      {available && <DestinationExplanation kind={props.profile.kind} />}
      {!available && <small className={styles.destinationReason}>{t(profileReasonKey(props.profile.errorCode))}</small>}
    </button>
  );
}

function MissingDestination({ kind, sender }: { kind: IntakeProfileKind; sender: string }) {
  const { t } = useTranslation();
  return (
    <button type="button" className={styles.destinationOption} disabled aria-pressed={false}>
      <span className={styles.destinationRadio} aria-hidden="true" />
      <DestinationIdentity kind={kind} sender={sender} available={false} />
      <small className={styles.destinationReason}>{t(setupHintKey(kind))}</small>
    </button>
  );
}

function DestinationIdentity(props: { kind: IntakeProfileKind; available: boolean; sender: string }) {
  const { t } = useTranslation();
  return (
    <span className={styles.destinationIdentity}>
      <strong>{t(`instrumentation.v2.profileKind.${props.kind}`)}</strong>
      <span data-intake-route={props.kind} className={styles.destinationRoute}>
        {t(`instrumentation.v2.profileRoute.${props.kind}`, { sender: props.sender })}
      </span>
      <span className={styles.destinationAvailability}>
        {t(`instrumentation.v2.profileAvailability.${props.available ? 'available' : 'unavailable'}`)}
      </span>
    </span>
  );
}

function DestinationExplanation({ kind }: { kind: IntakeProfileKind }) {
  const { t } = useTranslation();
  return (
    <span className={styles.destinationExplanation}>
      <span>{t(`instrumentation.v2.profilePurpose.${kind}`)}</span>
    </span>
  );
}

function setupHintKey(kind: IntakeProfileKind) {
  if (kind === 'server') return 'instrumentation.v2.serverSetupHint';
  if (kind === 'hertzbeat_collector') return 'instrumentation.v2.hybridCollectorSetupHint';
  return 'instrumentation.v2.externalCollectorSetupHint';
}

function profileReasonKey(errorCode?: string) {
  if (errorCode === 'intake_profile_not_advertised') return 'instrumentation.v2.profileReason.notAdvertised';
  if (errorCode === 'intake_profile_advertisement_invalid') {
    return 'instrumentation.v2.profileReason.invalidAdvertisement';
  }
  if (errorCode === 'intake_profile_unavailable') {
    return 'instrumentation.v2.profileReason.destinationUnavailable';
  }
  return 'instrumentation.v2.profileReason.unavailable';
}
