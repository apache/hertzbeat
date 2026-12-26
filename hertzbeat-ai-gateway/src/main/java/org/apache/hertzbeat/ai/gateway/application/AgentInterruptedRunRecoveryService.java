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

import java.util.List;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicBoolean;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.ai.gateway.conversation.AgentRunService;
import org.apache.hertzbeat.ai.gateway.conversation.AgentRunStatus;
import org.apache.hertzbeat.ai.gateway.runtime.AgentRuntimeControlRegistry;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolCallLedgerService;
import org.apache.hertzbeat.ai.gateway.tool.core.AgentToolCallLedgerService.InterruptedMutationState;
import org.apache.hertzbeat.common.entity.agent.AgentRun;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionOperations;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Recovers interrupted non-scheduled Agent Gateway runs left active after a process restart so
 * their owning sessions do not remain permanently blocked. Runs as a {@link SmartLifecycle}
 * before the embedded web server begins accepting requests.
 */
@Slf4j
@Service
public class AgentInterruptedRunRecoveryService implements SmartLifecycle {

    // Runs after early configuration initializers (Ordered.HIGHEST_PRECEDENCE) and strictly
    // before embedded web server startup (Integer.MAX_VALUE - 1) so no incoming HTTP requests
    // race with startup recovery.
    static final int LIFECYCLE_PHASE = 0;

    static final String INTERRUPTED_RUN_MESSAGE =
            "Agent run was interrupted by process restart.";
    static final String INTERRUPTED_IN_FLIGHT_MUTATION_MESSAGE =
            "Agent run was interrupted by process restart while a mutating tool was executing."
                    + " Verify target state before retrying.";
    static final String INTERRUPTED_EXECUTED_MUTATION_MESSAGE =
            "Agent run was interrupted by process restart after a mutating tool had already"
                    + " executed. Verify target state before retrying.";

    private final AgentRunService runService;
    private final AgentToolCallLedgerService toolCallLedgerService;
    private final AgentRuntimeControlRegistry controlRegistry;
    private final TransactionOperations transactionOperations;
    private final AtomicBoolean running = new AtomicBoolean(false);

    @Autowired
    public AgentInterruptedRunRecoveryService(
            AgentRunService runService,
            AgentToolCallLedgerService toolCallLedgerService,
            AgentRuntimeControlRegistry controlRegistry,
            ObjectProvider<PlatformTransactionManager> transactionManagerProvider) {
        this(
                runService,
                toolCallLedgerService,
                controlRegistry,
                resolveTransactionOperations(transactionManagerProvider));
    }

    AgentInterruptedRunRecoveryService(
            AgentRunService runService,
            AgentToolCallLedgerService toolCallLedgerService,
            AgentRuntimeControlRegistry controlRegistry) {
        this(
                runService,
                toolCallLedgerService,
                controlRegistry,
                TransactionOperations.withoutTransaction());
    }

    private AgentInterruptedRunRecoveryService(
            AgentRunService runService,
            AgentToolCallLedgerService toolCallLedgerService,
            AgentRuntimeControlRegistry controlRegistry,
            TransactionOperations transactionOperations) {
        this.runService = runService;
        this.toolCallLedgerService = toolCallLedgerService;
        this.controlRegistry = controlRegistry;
        this.transactionOperations = transactionOperations;
    }

    @Override
    public void start() {
        if (!running.compareAndSet(false, true)) {
            return;
        }
        try {
            recoverInterruptedRuns();
        } catch (RuntimeException exception) {
            log.warn("Failed to scan interrupted Agent runs on startup", exception);
        }
    }

    @Override
    public void stop() {
        running.set(false);
    }

    @Override
    public boolean isRunning() {
        return running.get();
    }

    @Override
    public boolean isAutoStartup() {
        return true;
    }

    @Override
    public int getPhase() {
        return LIFECYCLE_PHASE;
    }

    public void recoverInterruptedRuns() {
        List<AgentRun> interruptedRuns = runService.findInterruptedNonScheduledRuns();
        int recovered = 0;
        for (AgentRun run : interruptedRuns) {
            if (run == null || run.getId() == null) {
                continue;
            }
            if (run.getRunUid() != null && controlRegistry.isActive(run.getRunUid())) {
                continue;
            }
            try {
                if (recoverSingleRun(run)) {
                    recovered++;
                }
            } catch (RuntimeException exception) {
                log.warn(
                        "Failed to recover interrupted Agent run {}",
                        run.getRunUid(),
                        exception);
            }
        }
        if (recovered > 0) {
            log.info(
                    "Recovered {} interrupted non-scheduled Agent run(s) on startup",
                    recovered);
        }
    }

    private boolean recoverSingleRun(AgentRun run) {
        Boolean transitioned =
                transactionOperations.execute(
                        status -> {
                            InterruptedMutationState mutationState =
                                    Objects.requireNonNullElse(
                                            toolCallLedgerService.classifyInterruptedMutation(
                                                    run.getId()),
                                            InterruptedMutationState.IN_FLIGHT);
                            AgentRunStatus targetStatus =
                                    mutationState == InterruptedMutationState.NONE
                                            ? AgentRunStatus.FAILED
                                            : AgentRunStatus.RECOVERY_REQUIRED;
                            String reason = interruptionReason(mutationState);
                            if (runService.reconcileInterruptedRun(run, targetStatus, reason)) {
                                toolCallLedgerService.terminalizeInterruptedToolCalls(run.getId());
                                return true;
                            }
                            return false;
                        });
        return Boolean.TRUE.equals(transitioned);
    }

    private static String interruptionReason(InterruptedMutationState state) {
        return switch (state) {
            case IN_FLIGHT -> INTERRUPTED_IN_FLIGHT_MUTATION_MESSAGE;
            case EXECUTED -> INTERRUPTED_EXECUTED_MUTATION_MESSAGE;
            case NONE -> INTERRUPTED_RUN_MESSAGE;
        };
    }

    private static TransactionOperations resolveTransactionOperations(
            ObjectProvider<PlatformTransactionManager> transactionManagerProvider) {
        PlatformTransactionManager transactionManager =
                transactionManagerProvider == null ? null : transactionManagerProvider.getIfAvailable();
        return transactionManager == null
                ? TransactionOperations.withoutTransaction()
                : new TransactionTemplate(transactionManager);
    }
}
