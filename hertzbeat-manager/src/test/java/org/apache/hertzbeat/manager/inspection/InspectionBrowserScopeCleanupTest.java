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

package org.apache.hertzbeat.manager.inspection;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.google.gson.JsonParser;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.collector.runtime.browser.BrowserFlowProcess;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceReply;
import org.junit.jupiter.api.Test;

class InspectionBrowserScopeCleanupTest {
    @Test
    void repeatedCloseDoesNotClaimSuccessWhileTheOriginalProcessCleanupIsUnconfirmed() {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserFlowProcess.class);
        when(gateway.openFlow(any(), anyLong())).thenReturn(process);
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        flows.execute("run", "scope", "reference", "open", JsonParser.parseString("{\"url\":\"http://localhost/\"}").getAsJsonObject(),
                null, System.currentTimeMillis() + 1000, 1000, () -> false);
        assertFalse(flows.closeScope("run", "scope"));
        assertFalse(flows.closeScope("run", "scope"));
        when(process.cleaned()).thenReturn(true);
        assertTrue(flows.closeScope("run", "scope"));
        assertTrue(flows.closeScope("run", "scope"));
    }

    @Test
    void documentTransferNeverLeavesAnUnownedGapForThePreviousPrivateClientToTake() {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserFlowProcess.class);
        when(gateway.openFlow(any(), anyLong())).thenReturn(process);
        when(process.available()).thenReturn(true);
        when(process.workspace(any())).thenReturn(new BrowserWorkspaceReply(null, List.of()));
        when(process.transferWorkspaceIfDesktopIdle(false)).thenReturn(new BrowserWorkspaceReply(null, List.of()));
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        flows.execute("run", "scope", "reference", "open", JsonParser.parseString("{\"url\":\"http://localhost/\"}").getAsJsonObject(),
                null, System.currentTimeMillis() + 1000, 1000, () -> false);
        flows.workspace("run", "scope", "alice", "old-private-client", new BrowserWorkspaceCommand("take", "take", null));
        flows.prepareDocumentClaim("run", "scope", "alice", "old-private-client", "new-private-client", false);
        assertEquals("WORKSPACE_OWNER_CONFLICT", assertThrows(InspectionBrowserFlows.WorkspaceException.class,
                () -> flows.workspace("run", "scope", "alice", "old-private-client", new BrowserWorkspaceCommand("stale", "take", null))).getMessage());
        flows.workspace("run", "scope", "alice", "new-private-client", new BrowserWorkspaceCommand("replacement", "take", null));
    }

    @Test
    void wholeRunCleanupRetainsUnconfirmedProcessesAndTheReaperOnlyClosesUnavailableScopes() {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var expired = mock(BrowserFlowProcess.class);
        var live = mock(BrowserFlowProcess.class);
        when(gateway.openFlow(any(), anyLong())).thenReturn(expired, live);
        when(live.available()).thenReturn(true);
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        var task = JsonParser.parseString("{\"url\":\"http://localhost/\"}").getAsJsonObject();
        flows.execute("expired-run", "scope", "reference", "open", task, null, System.currentTimeMillis() + 1000, 1000, () -> false);
        flows.execute("live-run", "scope", "reference", "open", task, null, System.currentTimeMillis() + 1000, 1000, () -> false);
        assertFalse(flows.close("expired-run"));
        assertFalse(flows.close("expired-run"));
        verify(expired, times(2)).close();
        when(expired.cleaned()).thenReturn(true);
        flows.reapUnavailable();
        assertTrue(flows.close("expired-run"));
        verify(live, never()).close();
        when(live.cleaned()).thenReturn(true);
        flows.shutdown();
        verify(live).close();
        assertThrows(IllegalArgumentException.class, () -> flows.execute("new-run", "scope", "reference", "open", task,
                null, System.currentTimeMillis() + 1000, 1000, () -> false));
    }

    @Test
    void busyDesktopTransferLeavesTheExistingOwnerAndItsConfirmedReplyIntact() {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var process = mock(BrowserFlowProcess.class);
        when(gateway.openFlow(any(), anyLong())).thenReturn(process);
        when(process.available()).thenReturn(true);
        when(process.workspace(any())).thenReturn(new BrowserWorkspaceReply(null, List.of()));
        when(process.transferWorkspaceIfDesktopIdle(true)).thenReturn(new BrowserWorkspaceReply("WORKSPACE_VIEWER_CONNECTED", List.of()));
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        flows.execute("run", "scope", "reference", "open", JsonParser.parseString("{\"url\":\"http://localhost/\"}").getAsJsonObject(),
                null, System.currentTimeMillis() + 1000, 1000, () -> false);
        flows.workspace("run", "scope", "alice", "old-client", new BrowserWorkspaceCommand("take", "take", null));
        assertEquals("WORKSPACE_VIEWER_CONNECTED", flows.prepareDocumentClaim("run", "scope", "alice", "old-client", "new-client", true).error());
        flows.workspace("run", "scope", "alice", "old-client", new BrowserWorkspaceCommand("frame", "frame", null));
        assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> flows.workspace("run", "scope", "alice", "new-client",
                new BrowserWorkspaceCommand("take-new", "take", null)));
    }

    @Test
    void oneDesktopRotationDoesNotBlockAnotherRunsWorkspace() throws Exception {
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var rotating = mock(BrowserFlowProcess.class);
        var other = mock(BrowserFlowProcess.class);
        when(gateway.openFlow(any(), anyLong())).thenReturn(rotating, other);
        for (var process : List.of(rotating, other)) {
            when(process.available()).thenReturn(true);
            when(process.workspace(any())).thenReturn(new BrowserWorkspaceReply(null, List.of()));
        }
        var entered = new CountDownLatch(1);
        var resume = new CountDownLatch(1);
        when(rotating.transferWorkspaceIfDesktopIdle(false)).thenAnswer(call -> {
            entered.countDown();
            if (!resume.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("test rotation timed out");
            return new BrowserWorkspaceReply(null, List.of());
        });
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        var task = JsonParser.parseString("{\"url\":\"http://localhost/\"}").getAsJsonObject();
        for (String run : List.of("rotating", "other")) {
            flows.execute(run, "scope", "reference", "open", task, null, System.currentTimeMillis() + 1000, 1000, () -> false);
            flows.workspace(run, "scope", "alice", "old-client", new BrowserWorkspaceCommand("take", "take", null));
        }
        try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
            var transfer = threads.submit(() -> flows.prepareDocumentClaim("rotating", "scope", "alice", "old-client", "new-client", false));
            try {
                assertTrue(entered.await(1, TimeUnit.SECONDS));
                assertEquals(null, threads.submit(() -> flows.workspace("other", "scope", "alice", "old-client",
                        new BrowserWorkspaceCommand("frame", "frame", null))).get(1, TimeUnit.SECONDS).error());
            } finally { resume.countDown(); }
            assertEquals(null, transfer.get(1, TimeUnit.SECONDS).error());
        }
    }
}
