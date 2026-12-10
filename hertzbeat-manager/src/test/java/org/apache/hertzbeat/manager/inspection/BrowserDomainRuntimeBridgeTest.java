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

import static org.apache.hertzbeat.common.constants.CommonConstants.MAIN_COLLECTOR_NODE;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.google.gson.JsonObject;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.apache.hertzbeat.collector.runtime.browser.BrowserDomainBootstrap;
import org.apache.hertzbeat.collector.runtime.browser.BrowserFlowProcess;
import org.apache.hertzbeat.collector.runtime.browser.BrowserInspectionRuntimeGateway;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeProperties;
import org.apache.hertzbeat.collector.runtime.browser.BrowserRuntimeRunner;
import org.apache.hertzbeat.collector.runtime.browser.BrowserWorkspaceCommand;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainHttpAccess;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainOwnedScopes;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicyService;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicyStore;
import org.apache.hertzbeat.manager.inspection.domain.BrowserDomainRuntimeTransport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;

/** Actual Collector/Node private pipes with synthetic ACKs; not proof of a native OS networking boundary. */
class BrowserDomainRuntimeBridgeTest {
    private static final String TARGET = "https://application.example./path";
    private static final String BASE = "https://application.example:443";
    private static final String DESTINATION = "https://identity.example:443";
    private static final String INTENT = "33333333-3333-4333-8333-333333333333";
    @TempDir Path directory;
    private BrowserDomainPolicyService sharedPolicy;
    private BrowserDomainHttpAccess sharedAccess;
    private BrowserDomainRuntimeTransport sharedTransport;
    private Runnable beforeLaunch = () -> { };

    @Test
    void firstTakeAdoptsTheBootstrapContextAndDuplicateTakeDoesNotRotateIt() throws Exception {
        try (var fixture = fixture("alice", "workspace-a", "APPLIED")) {
            var handle = fixture.hold();
            assertEquals(fixture.bootstrap.get().binding().contextId(), handle.session().contextId());
            var intents = fixture.transport.navigationIntents(handle);
            assertEquals(DESTINATION, intents.getFirst().origin());
            fixture.take();
            var duplicate = fixture.handle();
            assertEquals(handle.session(), duplicate.session());
            assertEquals(INTENT, fixture.transport.navigationIntents(duplicate).getFirst().intentId());
            var pending = fixture.policy.request(fixture.owner, handle.session(), DESTINATION, BrowserDomainPolicy.Navigation.POPUP,
                    intents.getFirst().expiresAt());
            fixture.policy.decide(fixture.owner, handle.session(), pending.pending().requestId(), BrowserDomainPolicy.Decision.ALLOW);
            assertEquals("APPLIED", fixture.transport.apply(duplicate, () -> fixture.policy.snapshot(fixture.owner, duplicate.session()), INTENT).status());
            assertTrue(fixture.process.get().available());
            String events = Files.readString(fixture.home.resolve("events.jsonl"));
            assertTrue(events.startsWith("bootstrap\nopen\nready\ntake\npending\ntake\npending\napply:2\n"), events);
        }
    }

    @Test
    void ownerTransferRevokesTheOldContextAndPreservesTheLeaseSequence() throws Exception {
        try (var fixture = fixture("alice", "workspace-a", "APPLIED")) {
            var first = fixture.hold();
            fixture.transport.navigationIntents(first);
            fixture.transport.apply(first, () -> fixture.policy.snapshot(fixture.owner, first.session()), null);
            var transferred = fixture.flows.prepareDocumentClaim(fixture.run, "direct-recording", "alice", fixture.client, "replacement", false);
            assertEquals(null, transferred.error());
            var next = fixture.flows.domain(fixture.run, "direct-recording", fixture.owner, "replacement");
            assertNotEquals(first.capturedSession().contextId(), next.session().contextId());
            assertThrows(InspectionBrowserFlows.WorkspaceException.class, first::check);
            fixture.policy.adopt(fixture.owner, next.session(), BASE);
            fixture.transport.navigationIntents(next);
            assertEquals("APPLIED", fixture.transport.apply(next, () -> fixture.policy.snapshot(fixture.owner, next.session()), null).status());
            assertTrue(fixture.process.get().available());
            assertTrue(Files.readString(fixture.home.resolve("events.jsonl")).contains("apply:2\n"));
        }
    }

    @Test
    void permanentDenySynchronizesAnotherOwnersCapturedScopeWithoutBorrowingItsSession() throws Exception {
        try (var alice = fixture("alice", "workspace-a", "APPLIED"); var bob = fixture("bob", "workspace-a", "APPLIED")) {
            var a = alice.hold();
            var b = bob.hold();
            alice.transport.navigationIntents(a);
            bob.transport.navigationIntents(b);
            // Shared durable partition, separate browser processes and session choices.
            var saved = alice.policy.putRule(alice.owner, MAIN_COLLECTOR_NODE, 0, BASE, BrowserDomainPolicy.Decision.DENY);
            assertEquals(1, saved.revision());
            var restrictions = alice.policy.revocationSnapshots(alice.owner, bob.owner, b.capturedSession());
            // Only the captured generation receives a deny-only snapshot; Alice never borrows Bob's public authority.
            assertFalse(restrictions.get().allowlist().contains(BASE));
            assertEquals("APPLIED", bob.transport.restrict(b, restrictions));
            assertTrue(bob.process.get().available());
            assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> bob.flows.domain(bob.run, "direct-recording", alice.owner, bob.client));
            assertEquals(2, bob.transport.active(bob.owner, MAIN_COLLECTOR_NODE).size());
            assertTrue(bob.transport.active(new InspectionRecordingStore.Owner("other", "workspace-b"), MAIN_COLLECTOR_NODE).isEmpty());
        }
    }

    @Test
    void cancelledNativeReceiptsPreserveTheSameDesktopWhileBadReceiptsCloseOnlyTheirScope() throws Exception {
        for (String status : List.of("SYNCED", "STALE_INTENT", "BAD_NONCE")) {
            try (var fixture = fixture("alice", "workspace-a", status)) {
                var handle = fixture.hold();
                fixture.transport.navigationIntents(handle);
                var intent = fixture.policy.request(fixture.owner, handle.session(), DESTINATION, BrowserDomainPolicy.Navigation.POPUP);
                fixture.policy.decide(fixture.owner, handle.session(), intent.pending().requestId(), BrowserDomainPolicy.Decision.ALLOW);
                var desktop = fixture.process.get().desktopView("/private-proxy");
                if ("BAD_NONCE".equals(status)) {
                    assertThrows(BrowserDomainPolicy.PolicyException.class, () -> fixture.transport.apply(handle,
                            () -> fixture.policy.snapshot(fixture.owner, handle.session()), INTENT));
                    assertFalse(fixture.process.get().available());
                } else {
                    assertEquals(status, fixture.transport.apply(handle, () -> fixture.policy.snapshot(fixture.owner, handle.session()), INTENT).status());
                    assertTrue(fixture.process.get().available());
                    assertEquals(desktop, fixture.process.get().desktopView("/private-proxy"));
                }
            }
        }
    }

    @Test
    void deniedInitialTargetPreventsWorkerLaunchAndPublicWorkspaceCannotOperateOwnedNamespace() throws Exception {
        try (var fixture = fixture("alice", "workspace-a", "APPLIED")) {
            fixture.policy.putRule(fixture.owner, MAIN_COLLECTOR_NODE, 0, BASE, BrowserDomainPolicy.Decision.DENY);
            assertThrows(org.springframework.web.server.ResponseStatusException.class, fixture::hold);
            assertEquals(null, fixture.process.get());
            fixture.policy.removeRule(fixture.owner, MAIN_COLLECTOR_NODE, 1, BASE);
        }
        try (var fixture = fixture("alice", "workspace-a", "APPLIED")) {
            fixture.hold();
            assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> fixture.flows.workspace(fixture.run, "direct-recording",
                    fixture.owner.principal(), fixture.client, new BrowserWorkspaceCommand("raw", "frame", null)));
            assertTrue(fixture.process.get().available());
        }
    }

    @Test
    void ruleChangeBetweenPreparationAndRegistrationCannotReachTheFirstGoto() throws Exception {
        try (var fixture = fixture("alice", "workspace-a", "APPLIED")) {
            beforeLaunch = () -> fixture.policy.putRule(fixture.owner, MAIN_COLLECTOR_NODE, 0, BASE, BrowserDomainPolicy.Decision.DENY);
            var error = assertThrows(BrowserDomainPolicy.PolicyException.class, fixture::hold);
            assertEquals("BROWSER_DOMAIN_POLICY_CONFLICT", error.getMessage());
            assertFalse(fixture.process.get().available());
            assertFalse(Files.exists(fixture.home.resolve("events.jsonl")));
        }
    }

    @Test
    void differentAuthenticatedWorkspaceCannotOpenTheDesktopEvenWithTheSameActorAndClient() throws Exception {
        try (var fixture = fixture("alice", "workspace-a", "APPLIED")) {
            fixture.hold();
            org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext.bindAuthenticatedWorkspaceId("workspace-b");
            try {
                assertEquals(403, assertThrows(InspectionBrowserFlows.WorkspaceException.class, () -> fixture.flows.desktop(
                        fixture.run, "direct-recording", "alice", fixture.client)).status());
                org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext.bindAuthenticatedWorkspaceId("workspace-a");
                fixture.flows.desktop(fixture.run, "direct-recording", "alice", fixture.client).check();
            } finally {
                org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext.clear();
            }
        }
    }

    private Fixture fixture(String actor, String workspace, String status) throws Exception {
        Path home = Files.createTempDirectory(directory, "pipe-");
        Files.writeString(home.resolve("flow-worker.mjs"), worker(status));
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setAdapter("deterministic-test");
        properties.setHome(home);
        properties.setArtifacts(home.resolve("artifacts"));
        properties.setWorker(home.resolve("worker.mjs"));
        properties.setRecordingEgressMode("namespace");
        properties.setWorkspaceTransport("neko");
        properties.setSmokescreenBinary("/synthetic/guest/smokescreen");
        var runner = new BrowserRuntimeRunner(properties);
        var gateway = mock(BrowserInspectionRuntimeGateway.class);
        var bootstrap = new AtomicReference<BrowserDomainBootstrap>();
        var process = new AtomicReference<BrowserFlowProcess>();
        when(gateway.openRecording(any(), anyLong(), any())).thenAnswer(call -> {
            beforeLaunch.run();
            bootstrap.set(call.getArgument(2));
            process.set(runner.openRecording(call.getArgument(0), call.getArgument(1), call.getArgument(2)));
            return process.get();
        });
        if (sharedPolicy == null) {
            var source = InspectionRecordingCheckpointTest.source();
            var sql = new JdbcTemplate(source);
            sharedAccess = mock(BrowserDomainHttpAccess.class);
            sharedTransport = new BrowserDomainRuntimeTransport();
            sharedPolicy = new BrowserDomainPolicyService(new BrowserDomainPolicyStore(sql), sharedAccess, sharedTransport, Clock.systemUTC());
        }
        var policy = sharedPolicy;
        var access = sharedAccess;
        var transport = sharedTransport;
        var flows = new InspectionBrowserFlows(gateway, mock(BrowserInspectionSessions.class), mock(BrowserInspectionCredentialResolver.class));
        flows.setOwnedDomains(new BrowserDomainOwnedScopes(policy, access, transport));
        return new Fixture(new InspectionRecordingStore.Owner(actor, workspace), UUID.randomUUID().toString(), UUID.randomUUID().toString(),
                home, bootstrap, process, flows, policy, transport);
    }

    private record Fixture(InspectionRecordingStore.Owner owner, String run, String client, Path home,
                           AtomicReference<BrowserDomainBootstrap> bootstrap, AtomicReference<BrowserFlowProcess> process,
                           InspectionBrowserFlows flows, BrowserDomainPolicyService policy, BrowserDomainRuntimeTransport transport) implements AutoCloseable {
        InspectionBrowserFlows.DomainAccess hold() {
            var task = new JsonObject();
            task.addProperty("url", TARGET);
            task.addProperty("manualOnly", true);
            long deadline = System.currentTimeMillis() + 120000;
            assertTrue(flows.executeOwned(owner, run, "direct-recording", "recording", task, deadline, deadline, () -> false).passed());
            assertTrue(flows.executeRecording(run, "direct-recording", "recording", "ready", task, null, deadline, 2000, () -> false).passed());
            take();
            return handle();
        }

        void take() {
            assertEquals(null, flows.workspaceOwned(run, "direct-recording", owner, client,
                    new BrowserWorkspaceCommand(UUID.randomUUID().toString(), "take", null)).error());
        }

        InspectionBrowserFlows.DomainAccess handle() { return flows.domain(run, "direct-recording", owner, client); }

        @Override public void close() { flows.close(run); }
    }

    private static String worker(String status) {
        return """
                import {createInterface} from 'node:readline';
                import {appendFileSync} from 'node:fs';
                const status='%s',capability={status:'VERIFIED',mode:'managed-origin-v1',provider:'linux-managed-chromium',
                  generation:'44444444-4444-4444-8444-444444444444',networkPolicyFingerprint:'a'.repeat(64)};
                let bound=null;
                const mark=value=>appendFileSync(new URL('./events.jsonl',import.meta.url),value+'\\n');
                for await(const line of createInterface({input:process.stdin})) {
                  const c=JSON.parse(line);let r;
                  if(c.type==='close')break;
                  if(c.type==='execute'){
                    if(c.domainBootstrap){const b=c.domainBootstrap;bound=b.binding;mark('bootstrap');
                      process.stdout.write(JSON.stringify({kind:'domainBootstrap',id:c.id,...b,status:'APPLIED',capability,
                        intentId:undefined,allowlist:undefined})+'\\n');}
                    mark(c.request.task.phase);
                    r={kind:'result',id:c.id,result:{protocolVersion:2,runId:c.request.runId,taskId:'1',configRevision:c.request.configRevision,
                      status:'PASSED',executionMode:'DETERMINISTIC_TEST',modelRequestsUsed:0,
                      durationMs:1,cleanupStatus:'RETAINED',stage:'COMPLETE',steps:[]}};
                  }else if(c.type==='workspace'){
                    mark(c.action);if(c.action==='release')bound=null;
                    r={kind:'workspace',id:c.id,leaseExpiresAt:Math.min(c.deadline,Date.now()+60000),
                      ...(['take','record','stop'].includes(c.action)?{desktop:{provider:'neko',serverUrl:'http://127.0.0.1:32123',
                        token:'synthetic-private-token-123456',sessionId:'synthetic-desktop',width:1280,height:720,mediaPort:32124}}:{})};
                  }else{
                    if(bound===null)bound=c.binding;
                    if(JSON.stringify(c.binding)!==JSON.stringify(bound))throw new Error('BINDING_CHANGED');
                    r={kind:c.type,id:c.id,binding:c.binding,capability};
                    if(c.type==='domainPending'){mark('pending');r.intents=[{intentId:'%s',origin:'https://identity.example:443',
                      navigation:'POPUP',expiresAt:Math.min(c.binding.deadline,Date.now()+50000)}];}
                    else{mark('apply:'+c.seq);Object.assign(r,{seq:c.seq,nonce:status==='BAD_NONCE'?'55555555-5555-4555-8555-555555555555':c.nonce,
                      epoch:c.epoch,status:c.intentId===null?'APPLIED':status});}
                  }
                  process.stdout.write(JSON.stringify(r)+'\\n');
                }
                """.formatted(status, INTENT);
    }
}
