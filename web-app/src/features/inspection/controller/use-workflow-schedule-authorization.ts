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
import { useLayoutEffect, useMemo, useState } from 'react';
import { useSession } from '@/core/auth/session-context';
import type {
  WorkflowScheduleAuthorizationInput,
  WorkflowScheduleAuthorizationView
} from '../model/workflow-schedule-authorization';
type Ticket = {
  scope: object;
  input: WorkflowScheduleAuthorizationInput;
  current: () => boolean;
  resolve: (value: boolean) => void;
};
export function useWorkflowScheduleAuthorization() {
  const { session, loading, failure } = useSession();
  const identity = JSON.stringify([session, loading, failure]);
  const scope = useMemo(() => ({ identity }), [identity]);
  const [owner] = useState(() => new ScheduleAuthorizationOwner());
  const [state, publish] = useState<{ ticket: Ticket; checked: boolean }>();
  useLayoutEffect(() => {
    owner.enter(scope);
    return () => owner.leave(scope);
  }, [owner, scope]);
  const canUse = !loading && !failure && session?.authenticated === true && session.roles.includes('ADMIN');
  const confirm = (input: WorkflowScheduleAuthorizationInput, isCurrent: () => boolean = () => true) =>
    new Promise<boolean>(resolve => {
      const ticket: Ticket = { scope, input: structuredClone(input), current: isCurrent, resolve };
      if (owner.capture(ticket, canUse)) publish({ ticket, checked: false });
    });
  const visible = state?.ticket.scope === scope ? state : undefined;
  const ticket = visible?.ticket;
  const finish = (approved: boolean) => {
    if (ticket && owner.finish(ticket, approved)) publish(undefined);
  };
  const view: WorkflowScheduleAuthorizationView = {
    input: visible?.ticket.input,
    checked: visible?.checked ?? false,
    select: checked => {
      if (!ticket || !owner.select(ticket, checked)) return;
      publish({ ticket, checked });
    },
    confirm: () => finish(true),
    cancel: () => finish(false)
  };
  return { confirm, view };
}
class ScheduleAuthorizationOwner {
  #scope: object | undefined;
  #ticket: Ticket | undefined;
  #checked = false;
  enter(scope: object) {
    this.#scope = scope;
  }
  leave(scope: object) {
    if (this.#scope !== scope) return;
    const ticket = this.#ticket;
    this.#scope = undefined;
    this.#ticket = undefined;
    ticket?.resolve(false);
  }
  capture(ticket: Ticket, allowed: boolean) {
    if (!allowed || this.#scope !== ticket.scope || this.#ticket) {
      ticket.resolve(false);
      return false;
    }
    this.#ticket = ticket;
    this.#checked = false;
    return true;
  }
  current(ticket: Ticket) {
    return this.#ticket === ticket && this.#scope === ticket.scope;
  }
  select(ticket: Ticket, checked: boolean) {
    if (!this.current(ticket)) return false;
    this.#checked = checked;
    return true;
  }
  finish(ticket: Ticket, approved: boolean) {
    if (!this.current(ticket) || (approved && !this.#checked)) return false;
    this.#ticket = undefined;
    let current = false;
    try {
      current = approved && ticket.current();
    } catch {
      current = false;
    }
    ticket.resolve(approved && this.#checked && current);
    return true;
  }
}
