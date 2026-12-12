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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainReply;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.junit.jupiter.api.Test;

class BrowserRecordingSealTransportTest {
    final BrowserTargetScopeService targets = mock(BrowserTargetScopeService.class);
    final BrowserDomainTransport transport = mock(BrowserDomainTransport.class);
    final BrowserDomainChannel handle = mock(BrowserDomainChannel.class);
    final BrowserDomainOwnedScopes owned = new BrowserDomainOwnedScopes(null, mock(BrowserDomainHttpAccess.class), transport);
    final Owner owner = new Owner("tester", "workspace");
    final BrowserDomainPolicy.Session session = new BrowserDomainPolicy.Session(UUID.randomUUID().toString(), "direct-recording",
            UUID.randomUUID().toString(), "main-default-collector", 100000);
    final String reference = "recording:" + UUID.randomUUID();

    BrowserRecordingSealTransportTest() {
        owned.setTargets(targets);
        when(handle.capturedOwner()).thenReturn(owner);
        when(handle.capturedSession()).thenReturn(session);
        when(transport.observeTargets(handle)).thenReturn(new BrowserDomainReply("OBSERVED", null,
                new BrowserDomainReply.Capability("VERIFIED", BrowserTargetPolicy.PROTOCOL, "linux-managed-chromium",
                        UUID.randomUUID().toString(), "a".repeat(64)), List.of(), null, List.of()));
        when(targets.observe(eq(owner), eq(session), anyList(), anyList())).thenReturn(List.of());
    }

    @Test void finalNativeRejectionNeverSealsAndFailsClosed() {
        when(transport.apply(eq(handle), any(), isNull(), isNull())).thenReturn(new BrowserDomainTransport.Applied("STALE_INTENT", null));
        assertThrows(RuntimeException.class, () -> owned.sealRecording(handle, reference));
        verify(handle).failClosed();
        verify(targets, never()).sealRecording(any(), any(), anyString());
    }

    @Test void observationsAndNativeConfirmationPrecedeSealing() {
        when(transport.apply(eq(handle), any(), isNull(), isNull())).thenReturn(new BrowserDomainTransport.Applied("APPLIED", null));
        owned.sealRecording(handle, reference);
        var order = inOrder(transport, targets, handle);
        order.verify(transport).observeTargets(handle);
        order.verify(targets).observe(eq(owner), eq(session), anyList(), anyList());
        order.verify(transport).apply(eq(handle), any(), isNull(), isNull());
        order.verify(handle).check();
        order.verify(targets).sealRecording(owner, session, reference);
    }

    @Test void completingNavigationPreservesAnAlreadyObservedApproval() {
        var channel = new BrowserDomainRuntimeTransport();
        var lifecycle = new BrowserDomainOwnedScopes(null, mock(BrowserDomainHttpAccess.class), channel);
        lifecycle.setTargets(targets);
        var live = new BrowserDomainPolicy.Session(session.runId(), session.scope(), session.contextId(), session.collector(),
                System.currentTimeMillis() + 60000);
        var epoch = new BrowserDomainPolicy.Epoch(live.contextId(), 1, 1);
        var origin = "https://example.org:443";
        var snapshot = new BrowserDomainPolicy.Snapshot(epoch, List.of(origin));
        var intent = new BrowserDomainReply.Intent(UUID.randomUUID().toString(), origin, "TOP", live.expiresAt());
        var capability = new BrowserDomainReply.Capability("VERIFIED", BrowserTargetPolicy.PROTOCOL,
                "linux-managed-chromium", UUID.randomUUID().toString(), "a".repeat(64));
        when(handle.namespace()).thenReturn(true);
        when(handle.capturedSession()).thenReturn(live);
        when(handle.capability()).thenReturn(capability);
        when(targets.contains(owner, live)).thenReturn(true);
        when(targets.snapshot(owner, live)).thenReturn(snapshot);
        when(handle.observe()).thenReturn(new BrowserDomainReply("OBSERVED", null, capability, List.of(intent), null, List.of()));
        when(handle.apply(snapshot, intent.intentId(), false, "DENY")).thenReturn(
                new BrowserDomainReply("APPLIED", null, capability, List.of(), null, List.of()));

        lifecycle.register(handle, snapshot);
        channel.observeTargets(handle);
        lifecycle.acknowledge(handle);
        assertEquals(BrowserDomainPolicy.Capability.VERIFIED, channel.capability(owner, live));
        assertEquals("APPLIED", channel.apply(handle, () -> snapshot, intent.intentId(), "DENY").status());
        verify(handle).apply(snapshot, intent.intentId(), false, "DENY");
    }
}
