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

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import org.apache.hertzbeat.ai.gateway.conversation.AgentRunService;
import org.apache.hertzbeat.ai.gateway.conversation.AgentRunStatus;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeControlRegistry;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeEntryType;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolCallLedgerService;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolCallLedgerService.InterruptedMutationState;
import org.apache.hertzbeat.common.entity.agent.AgentRun;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.core.Ordered;

/**
 * Unit tests for {@link AgentInterruptedRunRecoveryService}.
 */
@ExtendWith(MockitoExtension.class)
class AgentInterruptedRunRecoveryServiceTest {

    @Mock
    private AgentRunService runService;

    @Mock
    private AgentToolCallLedgerService toolCallLedgerService;

    @Mock
    private AgentRuntimeControlRegistry controlRegistry;

    @Test
    void shouldFailInterruptedUserAndAlertRunsWithoutExecutedOrInFlightMutation() {
        AgentRun userRun = run(1L, "run_user", AgentRuntimeEntryType.USER_INPUT, AgentRunStatus.RUNNING);
        AgentRun alertRun = run(2L, "run_alert", AgentRuntimeEntryType.ALERT_TRIGGER, AgentRunStatus.CREATED);
        when(runService.findInterruptedNonScheduledRuns()).thenReturn(List.of(userRun, alertRun));
        when(controlRegistry.isActive("run_user")).thenReturn(false);
        when(controlRegistry.isActive("run_alert")).thenReturn(false);
        when(toolCallLedgerService.classifyInterruptedMutation(1L)).thenReturn(InterruptedMutationState.NONE);
        when(toolCallLedgerService.classifyInterruptedMutation(2L)).thenReturn(InterruptedMutationState.NONE);
        when(runService.reconcileInterruptedRun(
                userRun, AgentRunStatus.FAILED, AgentInterruptedRunRecoveryService.INTERRUPTED_RUN_MESSAGE))
                .thenReturn(true);
        when(runService.reconcileInterruptedRun(
                alertRun, AgentRunStatus.FAILED, AgentInterruptedRunRecoveryService.INTERRUPTED_RUN_MESSAGE))
                .thenReturn(true);

        service().recoverInterruptedRuns();

        verify(runService).reconcileInterruptedRun(
                userRun, AgentRunStatus.FAILED, AgentInterruptedRunRecoveryService.INTERRUPTED_RUN_MESSAGE);
        verify(runService).reconcileInterruptedRun(
                alertRun, AgentRunStatus.FAILED, AgentInterruptedRunRecoveryService.INTERRUPTED_RUN_MESSAGE);
        verify(toolCallLedgerService).terminalizeInterruptedToolCalls(1L);
        verify(toolCallLedgerService).terminalizeInterruptedToolCalls(2L);
    }

    @Test
    void shouldMarkInterruptedRunRecoveryRequiredWhenMutationWasInFlight() {
        AgentRun mutatingRun = run(3L, "run_mutation", AgentRuntimeEntryType.USER_INPUT, AgentRunStatus.RUNNING);
        when(runService.findInterruptedNonScheduledRuns()).thenReturn(List.of(mutatingRun));
        when(controlRegistry.isActive("run_mutation")).thenReturn(false);
        when(toolCallLedgerService.classifyInterruptedMutation(3L)).thenReturn(InterruptedMutationState.IN_FLIGHT);
        when(runService.reconcileInterruptedRun(
                mutatingRun,
                AgentRunStatus.RECOVERY_REQUIRED,
                AgentInterruptedRunRecoveryService.INTERRUPTED_IN_FLIGHT_MUTATION_MESSAGE))
                .thenReturn(true);

        service().recoverInterruptedRuns();

        verify(runService).reconcileInterruptedRun(
                mutatingRun,
                AgentRunStatus.RECOVERY_REQUIRED,
                AgentInterruptedRunRecoveryService.INTERRUPTED_IN_FLIGHT_MUTATION_MESSAGE);
        verify(toolCallLedgerService).terminalizeInterruptedToolCalls(3L);
    }

    @Test
    void shouldMarkInterruptedRunRecoveryRequiredWhenMutationAlreadyExecuted() {
        AgentRun completedMutationRun = run(
                8L, "run_completed_mutation", AgentRuntimeEntryType.USER_INPUT, AgentRunStatus.RUNNING);
        when(runService.findInterruptedNonScheduledRuns()).thenReturn(List.of(completedMutationRun));
        when(controlRegistry.isActive("run_completed_mutation")).thenReturn(false);
        when(toolCallLedgerService.classifyInterruptedMutation(8L)).thenReturn(InterruptedMutationState.EXECUTED);
        when(runService.reconcileInterruptedRun(
                completedMutationRun,
                AgentRunStatus.RECOVERY_REQUIRED,
                AgentInterruptedRunRecoveryService.INTERRUPTED_EXECUTED_MUTATION_MESSAGE))
                .thenReturn(true);

        service().recoverInterruptedRuns();

        verify(runService).reconcileInterruptedRun(
                completedMutationRun,
                AgentRunStatus.RECOVERY_REQUIRED,
                AgentInterruptedRunRecoveryService.INTERRUPTED_EXECUTED_MUTATION_MESSAGE);
        verify(toolCallLedgerService).terminalizeInterruptedToolCalls(8L);
    }

    @Test
    void shouldSkipRunsThatAreActiveInControlRegistryOrAlreadyTerminalized() {
        AgentRun activeRun = run(4L, "run_active", AgentRuntimeEntryType.USER_INPUT, AgentRunStatus.RUNNING);
        AgentRun racedRun = run(5L, "run_raced", AgentRuntimeEntryType.USER_INPUT, AgentRunStatus.RUNNING);
        when(runService.findInterruptedNonScheduledRuns()).thenReturn(List.of(activeRun, racedRun));
        when(controlRegistry.isActive("run_active")).thenReturn(true);
        when(controlRegistry.isActive("run_raced")).thenReturn(false);
        when(toolCallLedgerService.classifyInterruptedMutation(5L)).thenReturn(InterruptedMutationState.NONE);
        when(runService.reconcileInterruptedRun(
                racedRun, AgentRunStatus.FAILED, AgentInterruptedRunRecoveryService.INTERRUPTED_RUN_MESSAGE))
                .thenReturn(false);

        service().recoverInterruptedRuns();

        verify(runService, never()).reconcileInterruptedRun(
                org.mockito.ArgumentMatchers.eq(activeRun), any(), any());
        verify(toolCallLedgerService, never()).terminalizeInterruptedToolCalls(anyLong());
    }

    @Test
    void shouldContinueRecoveringOtherRunsWhenOneRunFails() {
        AgentRun brokenRun = run(6L, "run_broken", AgentRuntimeEntryType.USER_INPUT, AgentRunStatus.RUNNING);
        AgentRun healthyRun = run(7L, "run_healthy", AgentRuntimeEntryType.USER_INPUT, AgentRunStatus.RUNNING);
        when(runService.findInterruptedNonScheduledRuns()).thenReturn(List.of(brokenRun, healthyRun));
        when(controlRegistry.isActive("run_broken")).thenReturn(false);
        when(controlRegistry.isActive("run_healthy")).thenReturn(false);
        when(toolCallLedgerService.classifyInterruptedMutation(6L))
                .thenThrow(new IllegalStateException("ledger temporarily unavailable"));
        when(toolCallLedgerService.classifyInterruptedMutation(7L)).thenReturn(InterruptedMutationState.NONE);
        when(runService.reconcileInterruptedRun(
                healthyRun, AgentRunStatus.FAILED, AgentInterruptedRunRecoveryService.INTERRUPTED_RUN_MESSAGE))
                .thenReturn(true);

        service().recoverInterruptedRuns();

        verify(runService).reconcileInterruptedRun(
                healthyRun, AgentRunStatus.FAILED, AgentInterruptedRunRecoveryService.INTERRUPTED_RUN_MESSAGE);
        verify(toolCallLedgerService).terminalizeInterruptedToolCalls(7L);
    }

    @Test
    void smartLifecycleShouldRunBeforeWebServerIdempotentlyAndNotBlockStartupOnScanFailure() {
        AgentInterruptedRunRecoveryService recoveryService = service();
        assertTrue(recoveryService.isAutoStartup());
        assertTrue(recoveryService.getPhase() > Ordered.HIGHEST_PRECEDENCE + 10);
        assertTrue(recoveryService.getPhase() < Integer.MAX_VALUE - 1);
        assertFalse(recoveryService.isRunning());

        when(runService.findInterruptedNonScheduledRuns()).thenReturn(List.of());
        recoveryService.start();
        recoveryService.start();

        assertTrue(recoveryService.isRunning());
        verify(runService, times(1)).findInterruptedNonScheduledRuns();

        recoveryService.stop();
        assertFalse(recoveryService.isRunning());

        when(runService.findInterruptedNonScheduledRuns())
                .thenThrow(new IllegalStateException("database temporarily unavailable"));
        recoveryService.start();
        assertTrue(recoveryService.isRunning());
    }

    private AgentRun run(Long id, String runUid, AgentRuntimeEntryType entryType, AgentRunStatus status) {
        return AgentRun.builder()
                .id(id)
                .runUid(runUid)
                .sessionId(100L + id)
                .entryType(entryType.name())
                .status(status.name())
                .build();
    }

    private AgentInterruptedRunRecoveryService service() {
        return new AgentInterruptedRunRecoveryService(
                runService, toolCallLedgerService, controlRegistry);
    }
}
