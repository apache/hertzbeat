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
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.gson.JsonObject;
import java.lang.reflect.InvocationTargetException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore;
import org.apache.hertzbeat.manager.inspection.InspectionWorkflowStore;
import org.junit.jupiter.api.Test;

class BrowserRecordingAuthorizationProvenanceTest {
    final String id = UUID.randomUUID().toString();
    final String run = UUID.randomUUID().toString();
    final InspectionRecordingStore.Owner owner = new InspectionRecordingStore.Owner("tester", "workspace");
    final BrowserTargetPolicyStore store = mock(BrowserTargetPolicyStore.class);
    final BrowserFlowAuthorization authorization = new BrowserFlowAuthorization(store, mock(InspectionWorkflowStore.class),
            mock(InspectionRecordingStore.class), Clock.fixed(Instant.ofEpochMilli(2000), ZoneOffset.UTC), "main-default-collector");
    final BrowserTargetPolicyStore.Subject subject = new BrowserTargetPolicyStore.Subject(owner, "recording:" + id,
            "main-default-collector", "a".repeat(64));

    BrowserRecordingAuthorizationProvenanceTest() {
        when(store.subjects(any(), anyString(), anyString())).thenReturn(List.of(subject));
        var addresses = List.of("192.0.43.8");
        var observation = new BrowserTargetPolicy.Observation("https://www.iana.org:443", "DOCUMENT", "TOP", "document",
                addresses, 443, BrowserTargetPolicy.fingerprint(addresses), UUID.randomUUID().toString(), 1000, 10000, false);
        when(store.read(subject)).thenReturn(new BrowserTargetPolicyStore.Stored(0, List.of(), 1,
                List.of(new BrowserTargetPolicyStore.Observed("direct-recording", observation))));
    }

    JsonObject source(String phase, Boolean complete) {
        var content = new JsonObject();
        var record = new JsonObject();
        var direct = new JsonObject();
        record.addProperty("runId", run);
        record.addProperty("phase", phase);
        direct.addProperty("state", "closed");
        if (complete != null) direct.addProperty("provenanceComplete", complete);
        direct.addProperty("provenanceRunId", run);
        record.add("direct", direct);
        content.add("recording", record);
        return content;
    }

    void copy(JsonObject content) throws Exception {
        var method = BrowserFlowAuthorization.class.getDeclaredMethod("copyRecordingMetadataLocked", InspectionRecordingStore.Owner.class,
                String.class, String.class, List.class, JsonObject.class);
        method.setAccessible(true);
        try {
            method.invoke(authorization, owner, id, "workflow", List.of(new BrowserFlowAuthorization.Root("open", "https://www.iana.org:443",
                    "main-default-collector")), content);
        } catch (InvocationTargetException failure) {
            if (failure.getCause() instanceof RuntimeException runtime) throw runtime;
            throw failure;
        }
    }

    @Test void sealedReturnedRecordDoesNotRequireImportedPhase() throws Exception {
        copy(source("returned", true));
        verify(store).observe(any(), anyList(), anyLong());
    }

    @Test void missingOrIncompleteLegacyProvenanceNeverFallsBackToSharedSubject() {
        var missing = assertThrows(RuntimeException.class, () -> copy(source("returned", null)));
        assertEquals("BROWSER_TARGET_RECORDING_PROVENANCE_REQUIRED", missing.getMessage());
        assertEquals("BROWSER_TARGET_RECORDING_PROVENANCE_INCOMPLETE",
                assertThrows(RuntimeException.class, () -> copy(source("returned", false))).getMessage());
        verify(store, never()).observe(any(), anyList(), anyLong());
    }

    @Test void currentRunAndClosedStateMustMatchSeal() {
        var content = source("returned", true);
        content.getAsJsonObject("recording").addProperty("runId", UUID.randomUUID().toString());
        JsonObject changedRun = content;
        assertThrows(RuntimeException.class, () -> copy(changedRun));
        content = source("returned", true);
        content.getAsJsonObject("recording").getAsJsonObject("direct").addProperty("state", "started");
        JsonObject open = content;
        assertThrows(RuntimeException.class, () -> copy(open));
        verify(store, never()).observe(any(), anyList(), anyLong());
    }

    @Test void multipleRealmsNeverSelectNewest() {
        when(store.subjects(any(), anyString(), anyString())).thenReturn(List.of(subject,
                new BrowserTargetPolicyStore.Subject(owner, "recording:" + id, "main-default-collector", "b".repeat(64))));
        assertEquals("BROWSER_TARGET_RECORDING_REALM_AMBIGUOUS",
                assertThrows(RuntimeException.class, () -> copy(source("returned", true))).getMessage());
        verify(store, never()).observe(any(), anyList(), anyLong());
    }

    @Test void existingNonDirectDedicatedSourceRemainsCompatible() throws Exception {
        var content = source("review", null);
        content.getAsJsonObject("recording").remove("direct");
        copy(content);
        verify(store).observe(any(), anyList(), anyLong());
    }
}
