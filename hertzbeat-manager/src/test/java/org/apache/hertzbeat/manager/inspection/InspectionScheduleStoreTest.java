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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.any;
import static org.mockito.Mockito.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.util.List;
import org.apache.hertzbeat.common.runtime.BusinessRuntimeGate;
import org.apache.hertzbeat.common.runtime.RuntimeMode;
import org.apache.hertzbeat.manager.inspection.domain.BrowserFlowAuthorization;
import org.apache.hertzbeat.manager.inspection.domain.BrowserRunAuthorization;
import org.springframework.beans.factory.ObjectProvider;
import org.apache.hertzbeat.manager.model.ModelProfileService;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

class InspectionScheduleStoreTest {
    private record Fixture(InspectionWorkflowStore workflows, InspectionScheduleStore schedules, ModelProfileService models, JdbcTemplate sql) { }

    private Fixture fixture() throws Exception {
        var source = PublicB200Schema.fresh("schedule");
        var sql = new JdbcTemplate(source);
        var transactions = new TransactionTemplate(new DataSourceTransactionManager(source));
        var models = mock(ModelProfileService.class);
        var workflows = new InspectionWorkflowStore(sql, transactions, models);
        return new Fixture(workflows, new InspectionScheduleStore(sql, transactions, workflows), models, sql);
    }

    @Test
    void previewAndEnableCheckTheSameSerializedInputBytesAsScheduledAdmission() throws Exception {
        var fixture = fixture();
        var definition = InspectionWorkflowStoreTest.definition();
        for (String schema : List.of("inputSchema", "outputSchema")) {
            definition.getAsJsonObject(schema).getAsJsonObject("properties").getAsJsonObject("score").addProperty("type", "string");
        }
        var draft = fixture.workflows.saveDraft(null, "Input budget", 0, definition);
        var version = fixture.workflows.publish(draft.id(), 1);
        var owner = new InspectionRecordingStore.Owner("alice", "workspace-a");
        var authorization = new BrowserRunAuthorization(fixture.sql, mock(BrowserFlowAuthorization.class));
        fixture.schedules.setAuthorization(authorization);
        String multibyte = "\u20ac".repeat(21_841);
        for (String value : List.of(multibyte + "ab", "<".repeat(10_921))) {
            String json = "{\"score\":\"" + value + "\"}";
            var write = new InspectionScheduleStore.Write(0, version.reference(), true, 60_000, json, 1000);
            assertEquals("INVALID_SCHEDULE", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> fixture.schedules.preview(owner, draft.id(), write)).getMessage());
            assertEquals("INVALID_SCHEDULE", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                    () -> fixture.schedules.saveOwned(owner, draft.id(), write, 0)).getMessage());
            assertEquals(0, fixture.schedules.get(draft.id()).version());
        }
        String exact = "{\"score\":\"" + multibyte + "a\"}";
        var write = new InspectionScheduleStore.Write(0, version.reference(), true, 60_000, exact, 1000);
        fixture.schedules.preview(owner, draft.id(), write);
        fixture.schedules.saveOwned(owner, draft.id(), write, 0);
        var dispatch = fixture.schedules.claimDue(60_000).getFirst();
        var run = fixture.schedules.withCurrentDispatch(dispatch, () -> {
            var accepted = fixture.workflows.enqueueScheduled(dispatch.workflowRef(), InspectionWorkflowStore.object(dispatch.inputsJson()), dispatch.timeoutMs(), null);
            fixture.schedules.admitted(dispatch, accepted);
            return accepted;
        });
        assertEquals(65_536, run.inputsJson().getBytes(StandardCharsets.UTF_8).length);
        assertEquals(owner, authorization.schedule(draft.id()).owner());
        String legacy = "{\"score\":\"" + multibyte + "ab\"}";
        fixture.sql.update("update hzb_inspection_schedule set inputs_json=? where workflow_id=?", legacy, draft.id());
        var pause = new InspectionScheduleStore.Write(1, version.reference(), false, 60_000, legacy, 1000);
        assertFalse(fixture.schedules.saveOwned(owner, draft.id(), pause, 60_001).enabled());
        assertTrue(fixture.schedules.claimDue(120_000).isEmpty());
    }

    @Test
    void claimedDispatchIsFrozenAndPauseOrConfigurationChangeRejectsAdmission() throws Exception {
        var f = fixture();
        var draft = f.workflows.saveDraft(null, "Frozen dispatch", 0, InspectionWorkflowStoreTest.definition());
        var version = f.workflows.publish(draft.id(), 1);
        f.schedules.save(draft.id(), new InspectionScheduleStore.Write(0, version.reference(), true, 60000, "{}", 1000), 0);
        var claimed = f.schedules.claimDue(60000).getFirst();
        assertEquals(1, claimed.configVersion());
        assertEquals("admitted", f.schedules.withCurrentDispatch(claimed, () -> "admitted"));
        var run = f.schedules.withCurrentDispatch(claimed, () -> {
            var accepted = f.workflows.enqueueScheduled(claimed.workflowRef(), new com.google.gson.JsonObject(), claimed.timeoutMs(), null);
            f.schedules.admitted(claimed, accepted);
            return accepted;
        });
        f.workflows.finish(run.id(), "SUCCEEDED", null, new com.google.gson.JsonObject(), true);
        assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.schedules.withCurrentDispatch(claimed, () -> f.workflows.enqueueScheduled(claimed.workflowRef(), new com.google.gson.JsonObject(), claimed.timeoutMs(), null)));

        f.schedules.save(draft.id(), new InspectionScheduleStore.Write(1, version.reference(), false, 60000, "{}", 1000), 60001);
        assertEquals("SCHEDULE_DISPATCH_REVOKED", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.schedules.withCurrentDispatch(claimed, () -> "must not run")).getMessage());
        f.schedules.save(draft.id(), new InspectionScheduleStore.Write(2, version.reference(), true, 60000, "{}", 2000), 60002);
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.schedules.withCurrentDispatch(claimed, () -> "must not run"));
    }

    @Test
    void unavailableFrozenProfileRejectsEnableButAllowsPause() throws Exception {
        var f = fixture();
        String profile = "11111111-1111-1111-1111-111111111111@1";
        var view = mock(org.apache.hertzbeat.manager.model.ModelProfileRevision.View.class);
        when(view.capability()).thenReturn("LANGUAGE");
        when(view.credentialRevoked()).thenReturn(false, true);
        when(f.models.view(profile)).thenReturn(view);
        var childDefinition = InspectionWorkflowStoreTest.definition();
        var graph = childDefinition.getAsJsonObject("graph");
        graph.getAsJsonArray("nodes").add(com.google.gson.JsonParser.parseString("""
                {"id":"personal","data":{"type":"hb.action","action":"language","modelProfile":"%s",
                "capability":"LANGUAGE","parameters":{"prompt":"synthetic"},"inputs":{},"outputSchema":{"type":"object"}}}
                """.formatted(profile)));
        graph.add("edges", com.google.gson.JsonParser.parseString("""
                [{"source":"start","target":"personal"},{"source":"personal","target":"end"}]
                """));
        var child = f.workflows.saveDraft(null, "Personal child", 0, childDefinition);
        var childVersion = f.workflows.publish(child.id(), 1);
        var parentDefinition = InspectionWorkflowStoreTest.definition();
        var parentGraph = parentDefinition.getAsJsonObject("graph");
        parentGraph.getAsJsonArray("nodes").add(com.google.gson.JsonParser.parseString("""
                {"id":"call","data":{"type":"hb.call","workflowRef":"%s","inputs":{}}}
                """.formatted(childVersion.reference())));
        parentGraph.add("edges", com.google.gson.JsonParser.parseString("""
                [{"source":"start","target":"call"},{"source":"call","target":"end"}]
                """));
        var parent = f.workflows.saveDraft(null, "Parent", 0, parentDefinition);
        var version = f.workflows.publish(parent.id(), 1);
        assertEquals("MODEL_CAPABILITY_OR_REVISION_UNAVAILABLE", assertThrows(InspectionWorkflowStore.WorkflowException.class,
                () -> f.schedules.save(parent.id(), new InspectionScheduleStore.Write(0, version.reference(),
                        true, 60000, "{}", 5000), 0)).getMessage());
        assertFalse(f.schedules.get(parent.id()).enabled());
        assertEquals(0, f.schedules.get(parent.id()).version());
        assertFalse(f.schedules.save(parent.id(), new InspectionScheduleStore.Write(0, version.reference(),
                false, 60000, "{}", 5000), 0).enabled());
        assertTrue(f.schedules.claimDue(999999).isEmpty());
    }

    @Test
    void draftTrialCannotBindToSchedule() throws Exception {
        var f = fixture();
        var run = f.workflows.enqueueDraft(null, "Synthetic trial", 0, InspectionWorkflowStoreTest.definition(), new com.google.gson.JsonObject(), 5000);
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.schedules.save(run.workflowId(),
                new InspectionScheduleStore.Write(0, run.workflowRef(), true, 60000, "{}", 5000), 1000));
        assertFalse(f.schedules.get(run.workflowId()).enabled());
    }

    @Test
    void fixedVersionPauseAndMissedIntervalsNeverCatchUp() throws Exception {
        var f = fixture();
        var draft = f.workflows.saveDraft(null, "Scheduled synthetic", 0, InspectionWorkflowStoreTest.definition());
        var published = f.workflows.publish(draft.id(), 1);
        var write = new InspectionScheduleStore.Write(0, published.reference(), false, 60_000, "{}", 5000);
        var paused = f.schedules.save(draft.id(), write, 1000);
        assertFalse(paused.enabled());
        assertTrue(f.schedules.claimDue(999_999).isEmpty());
        var enabled = f.schedules.save(draft.id(), new InspectionScheduleStore.Write(paused.version(),
                published.reference(), true, 60_000, "{}", 5000), 2000);
        assertEquals(62_000L, enabled.nextFireAt());
        assertTrue(f.schedules.claimDue(61_999).isEmpty());
        var due = f.schedules.claimDue(180_000);
        assertEquals(1, due.size());
        assertEquals(published.reference(), due.getFirst().workflowRef());
        assertTrue(f.schedules.claimDue(180_000).isEmpty());
        assertEquals(240_000L, f.schedules.get(draft.id()).nextFireAt());
        f.schedules.save(draft.id(), new InspectionScheduleStore.Write(enabled.version(),
                published.reference(), false, 60_000, "{}", 5000), 181_000);
        assertTrue(f.schedules.claimDue(900_000).isEmpty());
        assertEquals(1, f.schedules.occurrences(draft.id()).size());
    }

    @Test
    void restartMarksUncertainDispatchAndDoesNotReplayIt() throws Exception {
        var f = fixture();
        var draft = f.workflows.saveDraft(null, "Synthetic", 0, InspectionWorkflowStoreTest.definition());
        var version = f.workflows.publish(draft.id(), 1);
        f.schedules.save(draft.id(), new InspectionScheduleStore.Write(0, version.reference(), true, 60_000, "{}", 1000), 0);
        var dispatch = f.schedules.claimDue(60_000).getFirst();
        assertEquals(1, f.schedules.recoverDispatches());
        assertEquals("UNKNOWN", f.schedules.occurrences(draft.id()).getFirst().status());
        assertTrue(f.schedules.claimDue(60_000).isEmpty());
        f.schedules.complete(dispatch.id(), "SUBMITTED", "late", null);
        assertEquals("UNKNOWN", f.schedules.occurrences(draft.id()).getFirst().status());
        assertThrows(InspectionWorkflowStore.WorkflowException.class, () -> f.schedules.save(draft.id(),
                new InspectionScheduleStore.Write(0, version.reference(), true, 60_000, "{}", 1000), 60_000));
    }

    @Test
    void concurrentTimerClaimsAdmitOnlyOneOccurrence() throws Exception {
        var f = fixture();
        var draft = f.workflows.saveDraft(null, "Concurrent synthetic", 0, InspectionWorkflowStoreTest.definition());
        var version = f.workflows.publish(draft.id(), 1);
        f.schedules.save(draft.id(), new InspectionScheduleStore.Write(0, version.reference(), true, 60_000, "{}", 1000), 0);
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var a = pool.submit(() -> f.schedules.claimDue(60_000));
            var b = pool.submit(() -> f.schedules.claimDue(60_000));
            assertEquals(1, a.get().size() + b.get().size());
        }
        assertEquals(1, f.schedules.occurrences(draft.id()).size());
    }

    @Test
    @SuppressWarnings("unchecked")
    void setupAndUnprovisionedContextsDoNotRunInspectionMaintenance() throws Exception {
        var store = mock(InspectionScheduleStore.class);
        var actions = mock(InspectionActionStore.class);
        var workflows = mock(InspectionWorkflowStore.class);
        ObjectProvider<InspectionGraphExecutionService> provider = mock(ObjectProvider.class);
        var setup = new InspectionWorkflowScheduler(store, provider, true, workflows, actions,
                BusinessRuntimeGate.fixed(RuntimeMode.FULL_SETUP_GATED), true);
        setup.tick();
        setup.cleanupExpired();
        assertFalse(setup.enabled());
        verifyNoInteractions(workflows, store, actions, provider);

        var source = new DriverManagerDataSource("jdbc:h2:mem:inspection_empty", "sa", "");
        var empty = new InspectionWorkflowStore(new JdbcTemplate(source),
                new TransactionTemplate(new DataSourceTransactionManager(source)), mock(ModelProfileService.class));
        var unprovisioned = new InspectionWorkflowScheduler(store, provider, true, empty, actions,
                BusinessRuntimeGate.fixed(RuntimeMode.NORMAL), false);
        unprovisioned.tick();
        unprovisioned.cleanupExpired();
        assertFalse(unprovisioned.enabled());
        verifyNoInteractions(store, actions, provider);
    }

    @Test
    @SuppressWarnings("unchecked")
    void preprovisionedSchemaStillRecoversWhenAutomaticMigrationIsOff() throws Exception {
        var fixture = fixture();
        var actions = mock(InspectionActionStore.class);
        ObjectProvider<InspectionGraphExecutionService> provider = mock(ObjectProvider.class);
        var scheduler = new InspectionWorkflowScheduler(fixture.schedules, provider, false, fixture.workflows,
                actions, BusinessRuntimeGate.fixed(RuntimeMode.NORMAL), false);
        scheduler.cleanupExpired();
        verify(actions).recoverInterrupted();
        verify(actions).cleanupExpired();
        verifyNoInteractions(provider);
    }

    @Test
    @SuppressWarnings("unchecked")
    void disabledSchedulerRecoversWithoutDispatchingAndActiveManualRunIsSkipped() {
        var store = mock(InspectionScheduleStore.class);
        var executor = mock(InspectionGraphExecutionService.class);
        ObjectProvider<InspectionGraphExecutionService> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(executor);
        when(provider.getObject()).thenReturn(executor);
        var workflows = mock(InspectionWorkflowStore.class);
        var actions = mock(InspectionActionStore.class);
        var normal = BusinessRuntimeGate.fixed(RuntimeMode.NORMAL);
        var disabled = new InspectionWorkflowScheduler(store, provider, false, workflows, actions, normal, true);
        disabled.tick();
        verifyNoInteractions(executor);
        verify(store, org.mockito.Mockito.never()).claimDue(anyLong());
        verify(workflows).recoverInterrupted();
        verify(actions).recoverInterrupted();
        verify(store).recoverDispatches();

        var occurrence = new InspectionScheduleStore.Dispatch("occurrence", "workflow@1", "{}", 1000, 1, null);
        when(store.claimDue(anyLong())).thenReturn(List.of(occurrence), List.of());
        when(executor.submitScheduled(any())).thenThrow(InspectionWorkflowStore.error("WORKFLOW_RUN_ACTIVE"));
        var scheduler = new InspectionWorkflowScheduler(store, provider, true, workflows, actions, normal, true);
        scheduler.tick();
        scheduler.tick();
        verify(executor).submitScheduled(occurrence);
        verify(store).complete("occurrence", "SKIPPED_ACTIVE", null, "WORKFLOW_RUN_ACTIVE");
    }

}
