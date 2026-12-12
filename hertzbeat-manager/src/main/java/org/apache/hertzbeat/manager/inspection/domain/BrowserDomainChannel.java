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

import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;

/** Both coordinate operators and semantic Flows use this same private permission fence. */
public interface BrowserDomainChannel {
    BrowserDomainPolicy.Session session();

    void requireOwner(Owner owner);

    void check();

    boolean namespace();

    Owner capturedOwner();

    BrowserDomainPolicy.Session capturedSession();

    String initialOrigin();

    void checkNative();

    BrowserDomainReply observe();

    default BrowserDomainReply apply(BrowserDomainPolicy.Snapshot snapshot, String intentId, boolean restriction) {
        return apply(snapshot, intentId, restriction, intentId == null ? null : "ALLOW");
    }

    BrowserDomainReply apply(BrowserDomainPolicy.Snapshot snapshot, String intentId, boolean restriction, String intentDecision);

    BrowserTargetPolicy.RootReceipt rootAdmission();

    BrowserDomainReply.Capability capability();

    boolean failClosed();
}
