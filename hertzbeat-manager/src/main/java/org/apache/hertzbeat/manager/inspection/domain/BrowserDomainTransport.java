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

package org.apache.hertzbeat.manager.inspection.domain;

import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply;

/** Private network-boundary and document-navigation integration; HTTP inputs cannot assert verification. */
public interface BrowserDomainTransport extends BrowserDomainPolicyService.Egress {
    BrowserDomainPolicy.Capability capability(Owner owner, BrowserDomainPolicy.Session session);

    /** Events must originate in the exact live collector process, never from a browser request body. */
    List<NavigationIntent> navigationIntents(BrowserDomainChannel access);

    default BrowserDomainReply observeTargets(BrowserDomainChannel access) { throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_EGRESS_UNVERIFIED"); }

    /** Origin-only blocked navigation metadata; target URLs and authentication values never enter this interface. */
    record NavigationIntent(String intentId, String origin, BrowserDomainPolicy.Navigation kind, long expiresAt) {
        public NavigationIntent { origin = BrowserDomainOrigin.canonical(origin); }

        public NavigationIntent(String origin, BrowserDomainPolicy.Navigation kind) {
            this(UUID.randomUUID().toString(), origin, kind, System.currentTimeMillis() + 60000);
        }

        @Override public String toString() { return "BrowserDomainNavigation[redacted]"; }
    }

    default void register(BrowserDomainChannel handle, BrowserDomainPolicy.Snapshot candidate) { }

    default List<BrowserDomainChannel> active(Owner writer, String collector) { return List.of(); }

    default Applied apply(BrowserDomainChannel handle, Supplier<BrowserDomainPolicy.Snapshot> snapshot, String intentId) {
        throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_EGRESS_UNVERIFIED");
    }

    default Applied apply(BrowserDomainChannel handle, Supplier<BrowserDomainPolicy.Snapshot> snapshot, String intentId, String intentDecision) {
        return apply(handle, snapshot, intentId);
    }

    default String restrict(BrowserDomainChannel handle, Supplier<BrowserDomainPolicy.Snapshot> snapshot) {
        throw BrowserDomainPolicy.failure("BROWSER_DOMAIN_EGRESS_UNVERIFIED");
    }

    /** Native confirmation does not claim that a business navigation succeeded. */
    record Applied(String status, BrowserDomainPolicy.Snapshot snapshot) { }
}
