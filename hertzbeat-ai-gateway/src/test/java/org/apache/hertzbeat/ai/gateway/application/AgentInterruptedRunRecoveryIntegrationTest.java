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

package org.apache.hertzbeat.ai.gateway.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import jakarta.persistence.EntityManagerFactory;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.apache.hertzbeat.ai.gateway.application.GatewayCommand.InvokeCommand;
import org.apache.hertzbeat.ai.gateway.application.GatewayCommand.ReplyMode;
import org.apache.hertzbeat.ai.gateway.channel.core.ChannelId;
import org.apache.hertzbeat.ai.gateway.contract.GatewayEnvelope;
import org.apache.hertzbeat.ai.gateway.contract.UserInput;
import org.apache.hertzbeat.ai.gateway.conversation.AgentExecutionSummaryService;
import org.apache.hertzbeat.ai.gateway.conversation.AgentPendingApprovalQuery;
import org.apache.hertzbeat.ai.gateway.conversation.AgentRunService;
import org.apache.hertzbeat.ai.gateway.conversation.AgentRunSnapshot;
import org.apache.hertzbeat.ai.gateway.conversation.AgentRunSnapshotService;
import org.apache.hertzbeat.ai.gateway.conversation.AgentRunStatus;
import org.apache.hertzbeat.ai.gateway.conversation.AgentSessionKeyBuilder;
import org.apache.hertzbeat.ai.gateway.conversation.AgentSessionService;
import org.apache.hertzbeat.ai.gateway.conversation.AgentTranscriptRecorder;
import org.apache.hertzbeat.ai.gateway.conversation.persistence.AgentRunDao;
import org.apache.hertzbeat.ai.gateway.conversation.persistence.AgentSessionDao;
import org.apache.hertzbeat.ai.gateway.conversation.persistence.AgentTranscriptEntryDao;
import org.apache.hertzbeat.ai.gateway.identity.AgentActor;
import org.apache.hertzbeat.ai.gateway.runtime.AgentApprovalHandling;
import org.apache.hertzbeat.ai.gateway.runtime.AgentGroundingEvidenceVerifier;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeApprovalRegistry;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeControlRegistry;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeEntryType;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentApprovalActorVerifier;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentApprovalStatus;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentPolicyDecision;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentPolicyResult;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentPolicyService;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentTargetToolAuthorizer;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolAccess;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolCallLedgerService;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolDescriptor;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolExecutionOrchestrator;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolExecutionRequest;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolExecutionResult;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolExposure;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolOutput;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolRegistry;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolRisk;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolStatus;
import org.apache.hertzbeat.ai.gateway.tool.core.persistence.AgentToolCallDao;
import org.apache.hertzbeat.ai.gateway.tool.interaction.AgentInteractionInputService;
import org.apache.hertzbeat.alert.service.AlertService;
import org.apache.hertzbeat.common.entity.agent.AgentRun;
import org.apache.hertzbeat.common.entity.agent.AgentSession;
import org.apache.hertzbeat.common.entity.agent.AgentToolCall;
import org.apache.hertzbeat.manager.service.entity.EntityMonitorMetricTargetCanonicalizer;
import org.apache.hertzbeat.manager.service.entity.EntityWorkspaceQueryService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.orm.jpa.JpaTransactionManager;
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean;
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.EnableTransactionManagement;

/**
 * H2 integration proof that startup recovery unblocks interrupted non-scheduled runs while
 * preserving indeterminate mutation reconciliation and leaving scheduled runs untouched.
 */
@SpringJUnitConfig
@ContextConfiguration(classes = AgentInterruptedRunRecoveryIntegrationTest.TestApplication.class)
class AgentInterruptedRunRecoveryIntegrationTest {

    @Autowired
    private AgentRunAdmissionService admissionService;
    @Autowired
    private AgentInterruptedRunRecoveryService recoveryService;
    @Autowired
    private AgentRunService runService;
    @Autowired
    private AgentSessionService sessionService;
    @Autowired
    private AgentToolCallLedgerService toolCallLedgerService;
    @Autowired
    private AgentToolExecutionOrchestrator toolExecutionOrchestrator;
    @Autowired
    private AgentRunSnapshotService snapshotService;
    @Autowired
    private AgentPendingApprovalQuery pendingApprovalQuery;
    @Autowired
    private AgentSessionDao sessionDao;
    @Autowired
    private AgentRunDao runDao;
    @Autowired
    private AgentToolCallDao toolCallDao;
    @Autowired
    private AgentTranscriptEntryDao transcriptDao;
    @Autowired
    private FakeWriterCounter fakeWriterCounter;

    @AfterEach
    void cleanDatabase() {
        fakeWriterCounter.reset();
        toolCallDao.deleteAll();
        transcriptDao.deleteAll();
        runDao.deleteAll();
        sessionDao.deleteAll();
    }

    @Test
    void recoveryUnblocksSessionWaitingApprovalAndLeavesScheduledRunUntouched() {
        InvokeCommand first = userCommand("conv-approval", "msg-1", "create label env=demo");
        AgentRunAdmission admitted = admissionService.admit(first);
        AgentToolCall waitingCall = toolCallLedgerService.recordToolWaitingApproval(
                toolRequest(admitted, "call-1", "label.create", Map.of("name", "env", "value", "demo")),
                descriptor("label.create", AgentToolRisk.CHANGE),
                AgentPolicyResult.builder()
                        .decision(AgentPolicyDecision.REQUIRE_APPROVAL)
                        .risk(AgentToolRisk.CHANGE)
                        .reason("Approval required")
                        .build());

        AgentRun scheduleRun = persistRun(
                "schedule:1", "sched-msg-1", ChannelId.SYSTEM.id(),
                AgentActor.scheduleActor(), AgentRuntimeEntryType.SCHEDULE_TRIGGER, AgentRunStatus.RUNNING);

        InvokeCommand followUp = userCommand("conv-approval", "msg-2", "follow up after restart");
        IllegalStateException blocked = assertThrows(
                IllegalStateException.class, () -> admissionService.admit(followUp));
        assertEquals("Another Agent run is active in this session", blocked.getMessage());

        recoveryService.recoverInterruptedRuns();

        AgentRun recovered = runDao.findByRunUid(admitted.run().getRunUid()).orElseThrow();
        assertEquals(AgentRunStatus.FAILED.name(), recovered.getStatus());
        assertEquals(AgentInterruptedRunRecoveryService.INTERRUPTED_RUN_MESSAGE, recovered.getErrorMessage());
        assertNotNull(recovered.getCompletedAt());

        AgentToolCall expiredCall = toolCallDao.findById(waitingCall.getId()).orElseThrow();
        assertEquals(AgentToolStatus.DENIED.name(), expiredCall.getStatus());
        assertEquals(AgentApprovalStatus.EXPIRED.name(), expiredCall.getApprovalStatus());
        assertNotNull(expiredCall.getApprovalDecidedAt());
        assertNotNull(expiredCall.getApprovalReason());

        AgentPendingApprovalQuery.View approvals =
                pendingApprovalQuery.read(recovered.getRunUid(), first.envelope());
        assertEquals(1, approvals.approvals().size());
        assertEquals("EXPIRED", approvals.approvals().getFirst().status());
        assertFalse(approvals.approvals().getFirst().canDecide());

        AgentRunSnapshot snapshot = snapshotService.snapshot(admitted.session(), recovered);
        assertEquals(AgentRunStatus.FAILED.name(), snapshot.status());
        assertNotNull(snapshot.retryRequest());

        AgentRun untouchedSchedule = runDao.findByRunUid(scheduleRun.getRunUid()).orElseThrow();
        assertEquals(AgentRunStatus.RUNNING.name(), untouchedSchedule.getStatus());

        AgentRunAdmission nextAdmission = admissionService.admit(followUp);
        assertEquals(AgentRunAdmission.Decision.EXECUTE_NEW, nextAdmission.decision());
    }

    @Test
    void recoveryMarksInFlightMutationRunAsRecoveryRequiredAndDisablesBlindRetry() {
        InvokeCommand command = userCommand("conv-mutation", "msg-1", "create website monitor");
        AgentRunAdmission admitted = admissionService.admit(command);

        AgentToolCall inFlightMutation = toolCallLedgerService.recordToolStarted(
                toolRequest(admitted, "call-write", "monitor.create", Map.of("name", "site-1")),
                descriptor("monitor.create", AgentToolRisk.CHANGE),
                AgentPolicyResult.builder()
                        .decision(AgentPolicyDecision.ALLOW)
                        .risk(AgentToolRisk.CHANGE)
                        .reason("Allowed")
                        .build());
        AgentToolCall inFlightRead = toolCallLedgerService.recordToolStarted(
                toolRequest(admitted, "call-read", "monitor.query", Map.of()),
                descriptor("monitor.query", AgentToolRisk.READ),
                AgentPolicyResult.builder()
                        .decision(AgentPolicyDecision.ALLOW)
                        .risk(AgentToolRisk.READ)
                        .reason("Allowed")
                        .build());

        recoveryService.recoverInterruptedRuns();

        AgentRun recovered = runDao.findByRunUid(admitted.run().getRunUid()).orElseThrow();
        assertEquals(AgentRunStatus.RECOVERY_REQUIRED.name(), recovered.getStatus());
        assertEquals(
                AgentInterruptedRunRecoveryService.INTERRUPTED_IN_FLIGHT_MUTATION_MESSAGE,
                recovered.getErrorMessage());
        assertNotNull(recovered.getCompletedAt());

        AgentToolCall persistedMutation = toolCallDao.findById(inFlightMutation.getId()).orElseThrow();
        assertEquals(AgentToolStatus.RUNNING.name(), persistedMutation.getStatus());

        AgentToolCall persistedRead = toolCallDao.findById(inFlightRead.getId()).orElseThrow();
        assertEquals(AgentToolStatus.FAILED.name(), persistedRead.getStatus());

        AgentRunSnapshot snapshot = snapshotService.snapshot(admitted.session(), recovered);
        assertEquals(AgentRunStatus.RECOVERY_REQUIRED.name(), snapshot.status());
        assertNull(snapshot.retryRequest());

        AgentRunAdmission nextAdmission = admissionService.admit(
                userCommand("conv-mutation", "msg-2", "verify whether monitor was created"));
        assertEquals(AgentRunAdmission.Decision.EXECUTE_NEW, nextAdmission.decision());
    }

    @Test
    void recoveryRequiresReconciliationAfterCompletedMutationAndPreventsDuplicateWriteOnRetry() {
        InvokeCommand command = userCommand("conv-completed-write", "msg-1", "create label env=demo");
        AgentRunAdmission admitted = admissionService.admit(command);

        AgentToolExecutionResult executionResult = toolExecutionOrchestrator.execute(
                toolRequest(admitted, "call-fake-write", "fake.write", Map.of("name", "env", "value", "demo")));
        assertEquals(AgentToolStatus.SUCCEEDED, executionResult.getStatus());
        assertEquals(1, fakeWriterCounter.succeededWrites());
        assertEquals(
                AgentRunStatus.RUNNING.name(),
                runDao.findByRunUid(admitted.run().getRunUid()).orElseThrow().getStatus());

        recoveryService.recoverInterruptedRuns();

        AgentRun recovered = runDao.findByRunUid(admitted.run().getRunUid()).orElseThrow();
        assertEquals(AgentRunStatus.RECOVERY_REQUIRED.name(), recovered.getStatus());
        assertEquals(
                AgentInterruptedRunRecoveryService.INTERRUPTED_EXECUTED_MUTATION_MESSAGE,
                recovered.getErrorMessage());
        assertNotNull(recovered.getCompletedAt());

        List<AgentToolCall> ledgerCalls = toolCallDao.findByRunIdOrderByGmtCreateAsc(recovered.getId());
        assertEquals(1, ledgerCalls.size());
        assertEquals(AgentToolStatus.SUCCEEDED.name(), ledgerCalls.getFirst().getStatus());

        // Normal retry path must require reconciliation (retryRequest is null) and replaying the
        // original command returns REPLAY_TERMINAL without re-executing the completed mutation.
        AgentRunSnapshot snapshot = snapshotService.snapshot(admitted.session(), recovered);
        assertEquals(AgentRunStatus.RECOVERY_REQUIRED.name(), snapshot.status());
        assertTrue(snapshot.replayAvailable());
        assertNull(snapshot.retryRequest());

        AgentRunAdmission replayed = admissionService.admit(command);
        assertEquals(AgentRunAdmission.Decision.REPLAY_TERMINAL, replayed.decision());
        assertEquals(1, fakeWriterCounter.succeededWrites());

        // The owning session is unblocked for follow-up reconciliation messages.
        AgentRunAdmission followUp = admissionService.admit(
                userCommand("conv-completed-write", "msg-2", "verify whether the label exists"));
        assertEquals(AgentRunAdmission.Decision.EXECUTE_NEW, followUp.decision());
        assertEquals(1, fakeWriterCounter.succeededWrites());
    }

    @Test
    void recoveryRequiresReconciliationAfterFailedMutationWhileDeniedMutationRemainsRetryable() {
        InvokeCommand failedWriteCommand = userCommand("conv-failed-write", "msg-1", "apply change");
        AgentRunAdmission failedWriteAdmitted = admissionService.admit(failedWriteCommand);
        AgentToolExecutionResult failedResult = toolExecutionOrchestrator.execute(
                toolRequest(failedWriteAdmitted, "call-fail-write", "fake.failing_write", Map.of("name", "env")));
        assertEquals(AgentToolStatus.FAILED, failedResult.getStatus());
        assertEquals(1, fakeWriterCounter.failedWrites());

        InvokeCommand deniedWriteCommand = userCommand("conv-denied-write", "msg-1", "apply denied change");
        AgentRunAdmission deniedWriteAdmitted = admissionService.admit(deniedWriteCommand);
        toolCallLedgerService.recordToolDenied(
                toolRequest(deniedWriteAdmitted, "call-denied-write", "fake.write", Map.of("name", "env")),
                descriptor("fake.write", AgentToolRisk.CHANGE),
                AgentPolicyResult.builder()
                        .decision(AgentPolicyDecision.DENY)
                        .risk(AgentToolRisk.CHANGE)
                        .reason("Denied before execution")
                        .build());

        recoveryService.recoverInterruptedRuns();

        AgentRun recoveredFailedWrite = runDao.findByRunUid(failedWriteAdmitted.run().getRunUid()).orElseThrow();
        assertEquals(AgentRunStatus.RECOVERY_REQUIRED.name(), recoveredFailedWrite.getStatus());
        assertEquals(
                AgentInterruptedRunRecoveryService.INTERRUPTED_EXECUTED_MUTATION_MESSAGE,
                recoveredFailedWrite.getErrorMessage());
        AgentRunSnapshot failedWriteSnapshot = snapshotService.snapshot(
                failedWriteAdmitted.session(), recoveredFailedWrite);
        assertNull(failedWriteSnapshot.retryRequest());
        assertEquals(1, fakeWriterCounter.failedWrites());
        assertEquals(
                AgentRunAdmission.Decision.EXECUTE_NEW,
                admissionService.admit(userCommand("conv-failed-write", "msg-2", "check state")).decision());

        AgentRun recoveredDeniedWrite = runDao.findByRunUid(deniedWriteAdmitted.run().getRunUid()).orElseThrow();
        assertEquals(AgentRunStatus.FAILED.name(), recoveredDeniedWrite.getStatus());
        assertEquals(AgentInterruptedRunRecoveryService.INTERRUPTED_RUN_MESSAGE, recoveredDeniedWrite.getErrorMessage());
        AgentRunSnapshot deniedWriteSnapshot = snapshotService.snapshot(
                deniedWriteAdmitted.session(), recoveredDeniedWrite);
        assertNotNull(deniedWriteSnapshot.retryRequest());
        assertEquals(
                AgentRunAdmission.Decision.EXECUTE_NEW,
                admissionService.admit(userCommand("conv-denied-write", "msg-2", "retry")).decision());
    }

    @Test
    void recoveryHandlesAlertRunningAndUserCreatedRunsWhileIgnoringScheduleCreatedRun() {
        AgentRun alertRunning = persistRun(
                "alert-analysis:1", "alert-msg-1", ChannelId.SYSTEM.id(),
                AgentActor.alertAnalysisActor(), AgentRuntimeEntryType.ALERT_TRIGGER, AgentRunStatus.RUNNING);
        AgentRun userCreated = persistRun(
                "conv-created", "created-msg-1", ChannelId.WEB_UI.id(),
                adminActor(), AgentRuntimeEntryType.USER_INPUT, AgentRunStatus.CREATED);
        AgentRun scheduleCreated = persistRun(
                "schedule:2", "sched-msg-2", ChannelId.SYSTEM.id(),
                AgentActor.scheduleActor(), AgentRuntimeEntryType.SCHEDULE_TRIGGER, AgentRunStatus.CREATED);

        recoveryService.recoverInterruptedRuns();

        assertEquals(
                AgentRunStatus.FAILED.name(),
                runDao.findByRunUid(alertRunning.getRunUid()).orElseThrow().getStatus());
        assertEquals(
                AgentRunStatus.FAILED.name(),
                runDao.findByRunUid(userCreated.getRunUid()).orElseThrow().getStatus());
        assertEquals(
                AgentRunStatus.CREATED.name(),
                runDao.findByRunUid(scheduleCreated.getRunUid()).orElseThrow().getStatus());
        assertTrue(runDao.findByRunUid(alertRunning.getRunUid()).orElseThrow().getCompletedAt() != null);
    }

    private AgentRun persistRun(
            String conversationId,
            String messageId,
            String channelId,
            AgentActor actor,
            AgentRuntimeEntryType entryType,
            AgentRunStatus status) {
        GatewayEnvelope envelope = GatewayEnvelope.builder()
                .channelId(channelId)
                .receivedAt(100L)
                .preferredLanguage("en-US")
                .workspaceId("default")
                .actor(actor)
                .build();
        UserInput input = UserInput.builder()
                .conversationId(conversationId)
                .messageId(messageId)
                .message(UserInput.Message.builder().text("check").build())
                .build();
        AgentSession session = sessionService.findOrCreateSession(envelope, input, entryType);
        AgentRun run = runService.createOrResumeRun(session, input, entryType);
        if (status == AgentRunStatus.RUNNING) {
            run = runService.markRunning(run);
        } else {
            run.setStatus(status.name());
            run.setGmtUpdate(LocalDateTime.now());
            run = runDao.save(run);
        }
        return run;
    }

    private InvokeCommand userCommand(String conversationId, String messageId, String text) {
        return InvokeCommand.builder()
                .envelope(GatewayEnvelope.builder()
                        .channelId(ChannelId.WEB_UI.id())
                        .receivedAt(100L)
                        .preferredLanguage("en-US")
                        .workspaceId("default")
                        .actor(adminActor())
                        .build())
                .replyMode(ReplyMode.STREAM)
                .commandId(messageId)
                .userInput(UserInput.builder()
                        .conversationId(conversationId)
                        .messageId(messageId)
                        .message(UserInput.Message.builder().text(text).build())
                        .build())
                .entryType(AgentRuntimeEntryType.USER_INPUT)
                .build();
    }

    private AgentToolExecutionRequest toolRequest(
            AgentRunAdmission admission, String toolCallId, String toolName, Map<String, Object> arguments) {
        return AgentToolExecutionRequest.builder()
                .runId(admission.run().getId())
                .runUid(admission.run().getRunUid())
                .runSessionId(admission.session().getId())
                .sessionUid(admission.session().getSessionUid())
                .workspaceId("default")
                .actor(adminActor())
                .entryType(AgentRuntimeEntryType.USER_INPUT)
                .approvalHandling(AgentApprovalHandling.WAIT_FOR_DECISION)
                .toolCallId(toolCallId)
                .toolName(toolName)
                .arguments(arguments)
                .build();
    }

    private AgentToolDescriptor descriptor(String toolName, AgentToolRisk risk) {
        return AgentToolDescriptor.builder()
                .name(toolName)
                .description(toolName)
                .inputSchema("{\"type\":\"object\"}")
                .risk(risk)
                .access(AgentToolAccess.USER)
                .exposure(AgentToolExposure.MODEL_ON_DEMAND)
                .namespace(toolName.substring(0, toolName.indexOf('.')))
                .build();
    }

    private AgentActor adminActor() {
        return AgentActor.builder().type("user").id("admin").roles(List.of("admin")).build();
    }

    @Configuration(proxyBeanMethods = false)
    @EnableJpaRepositories(basePackageClasses = {AgentSessionDao.class, AgentToolCallDao.class})
    @EnableTransactionManagement
    @Import({
            AgentInterruptedRunRecoveryService.class,
            AgentRunAdmissionService.class,
            AgentRunAdmissionTransaction.class,
            AgentRunService.class,
            AgentRunSnapshotService.class,
            AgentExecutionSummaryService.class,
            AgentPendingApprovalQuery.class,
            AgentGroundingEvidenceVerifier.class,
            AgentRuntimeApprovalRegistry.class,
            AgentRuntimeControlRegistry.class,
            AgentPolicyService.class,
            AgentToolCallLedgerService.class,
            AgentSessionKeyBuilder.class,
            AgentSessionService.class,
            AgentTranscriptRecorder.class,
            AgentTargetCanonicalizationService.class,
            AgentSingleAlertTargetAuthorityService.class,
            AgentEntityTargetAuthorityService.class,
            AgentTopologyTargetAuthorityService.class,
            AgentTraceTargetAuthorityService.class,
            AgentTraceTargetCanonicalizationAdapter.class,
            AgentLogTargetAuthorityService.class,
            AgentLogTargetCanonicalizationAdapter.class
    })
    static class TestApplication {

        @Bean
        DataSource dataSource() {
            DriverManagerDataSource dataSource = new DriverManagerDataSource();
            dataSource.setDriverClassName("org.h2.Driver");
            dataSource.setUrl(
                    "jdbc:h2:mem:agent-interrupted-recovery;MODE=MySQL;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=10000");
            dataSource.setUsername("sa");
            return dataSource;
        }

        @Bean
        LocalContainerEntityManagerFactoryBean entityManagerFactory(DataSource dataSource) {
            LocalContainerEntityManagerFactoryBean factory = new LocalContainerEntityManagerFactoryBean();
            factory.setDataSource(dataSource);
            factory.setPackagesToScan("org.apache.hertzbeat.common.entity.agent");
            factory.setJpaVendorAdapter(new HibernateJpaVendorAdapter());
            Map<String, Object> properties = new HashMap<>();
            properties.put("hibernate.hbm2ddl.auto", "create-drop");
            properties.put("hibernate.dialect", "org.hibernate.dialect.H2Dialect");
            factory.setJpaPropertyMap(properties);
            return factory;
        }

        @Bean
        PlatformTransactionManager transactionManager(EntityManagerFactory entityManagerFactory) {
            return new JpaTransactionManager(entityManagerFactory);
        }

        @Bean
        FakeWriterCounter fakeWriterCounter() {
            return new FakeWriterCounter();
        }

        @Bean
        AgentToolRegistry agentToolRegistry(FakeWriterCounter counter) {
            AgentToolRegistry registry = new AgentToolRegistry();
            registry.register(new AgentToolRegistry.RegisteredTool(
                    AgentToolDescriptor.builder()
                            .name("fake.write")
                            .description("Fake mutating tool for recovery regression tests")
                            .inputSchema("{\"type\":\"object\"}")
                            .risk(AgentToolRisk.CHANGE)
                            .access(AgentToolAccess.USER)
                            .exposure(AgentToolExposure.MODEL_ON_DEMAND)
                            .namespace("fake")
                            .build(),
                    context -> {
                        int count = counter.incrementSucceeded();
                        return AgentToolOutput.builder()
                                .status(AgentToolStatus.SUCCEEDED)
                                .modelContent("{\"written\":true,\"seq\":" + count + "}")
                                .build();
                    }));
            registry.register(new AgentToolRegistry.RegisteredTool(
                    AgentToolDescriptor.builder()
                            .name("fake.failing_write")
                            .description("Fake failing mutating tool for recovery regression tests")
                            .inputSchema("{\"type\":\"object\"}")
                            .risk(AgentToolRisk.CHANGE)
                            .access(AgentToolAccess.USER)
                            .exposure(AgentToolExposure.MODEL_ON_DEMAND)
                            .namespace("fake")
                            .build(),
                    context -> {
                        counter.incrementFailed();
                        return AgentToolOutput.builder()
                                .status(AgentToolStatus.FAILED)
                                .modelContent("{\"written\":false}")
                                .errorMessage("Downstream write timed out")
                                .build();
                    }));
            return registry;
        }

        @Bean
        AgentInteractionInputService agentInteractionInputService() {
            AgentInteractionInputService mock = org.mockito.Mockito.mock(AgentInteractionInputService.class);
            org.mockito.Mockito.when(mock.validateReference(org.mockito.ArgumentMatchers.any()))
                    .thenAnswer(invocation -> invocation.getArgument(0));
            org.mockito.Mockito.when(mock.mergeAndTake(org.mockito.ArgumentMatchers.any()))
                    .thenAnswer(invocation -> invocation.getArgument(0));
            return mock;
        }

        @Bean
        AgentTargetToolAuthorizer agentTargetToolAuthorizer() {
            AgentTargetToolAuthorizer mock = org.mockito.Mockito.mock(AgentTargetToolAuthorizer.class);
            org.mockito.Mockito.when(mock.denialReason(
                    org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any()))
                    .thenReturn(Optional.empty());
            return mock;
        }

        @Bean
        AgentToolExecutionOrchestrator agentToolExecutionOrchestrator(
                AgentToolRegistry registry,
                AgentPolicyService policyService,
                AgentToolCallLedgerService ledgerService,
                AgentInteractionInputService interactionInputService,
                AgentTargetToolAuthorizer targetToolAuthorizer) {
            return new AgentToolExecutionOrchestrator(
                    registry,
                    policyService,
                    ledgerService,
                    interactionInputService,
                    targetToolAuthorizer);
        }

        @Bean
        AgentApprovalActorVerifier agentApprovalActorVerifier() {
            return org.mockito.Mockito.mock(AgentApprovalActorVerifier.class);
        }

        @Bean
        EntityMonitorMetricTargetCanonicalizer entityMonitorMetricTargetCanonicalizer() {
            return org.mockito.Mockito.mock(EntityMonitorMetricTargetCanonicalizer.class);
        }

        @Bean
        AgentIncidentTargetAuthorityService incidentTargetAuthorityService() {
            return org.mockito.Mockito.mock(AgentIncidentTargetAuthorityService.class);
        }

        @Bean
        AgentEntityInvestigationAuthorityService entityInvestigationAuthorityService() {
            return org.mockito.Mockito.mock(AgentEntityInvestigationAuthorityService.class);
        }

        @Bean
        AlertService alertService() {
            return org.mockito.Mockito.mock(AlertService.class);
        }

        @Bean
        EntityWorkspaceQueryService entityWorkspaceQueryService() {
            return org.mockito.Mockito.mock(EntityWorkspaceQueryService.class);
        }

        @Bean
        org.apache.hertzbeat.observability.traces.service.EntityTraceQueryService entityTraceQueryService() {
            return org.mockito.Mockito.mock(
                    org.apache.hertzbeat.observability.traces.service.EntityTraceQueryService.class);
        }

        @Bean
        org.apache.hertzbeat.observability.logs.service.LogQueryService logQueryService() {
            return org.mockito.Mockito.mock(
                    org.apache.hertzbeat.observability.logs.service.LogQueryService.class);
        }
    }

    static final class FakeWriterCounter {
        private final AtomicInteger succeeded = new AtomicInteger();
        private final AtomicInteger failed = new AtomicInteger();

        int incrementSucceeded() {
            return succeeded.incrementAndGet();
        }

        int incrementFailed() {
            return failed.incrementAndGet();
        }

        int succeededWrites() {
            return succeeded.get();
        }

        int failedWrites() {
            return failed.get();
        }

        void reset() {
            succeeded.set(0);
            failed.set(0);
        }
    }
}
