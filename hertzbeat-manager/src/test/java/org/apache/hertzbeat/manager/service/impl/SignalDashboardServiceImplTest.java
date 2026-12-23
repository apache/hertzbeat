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

package org.apache.hertzbeat.manager.service.impl;

import org.apache.hertzbeat.manager.service.metric.NativeDashboardMetricService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import org.apache.hertzbeat.common.entity.dto.SignalDashboard;
import org.apache.hertzbeat.common.entity.manager.SignalDashboardEntity;
import org.apache.hertzbeat.manager.dao.SignalDashboardDao;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;

/**
 * Test case for {@link SignalDashboardServiceImpl}.
 */
@ExtendWith(MockitoExtension.class)
class SignalDashboardServiceImplTest {
    @BeforeEach
    void bindWorkspace() {
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("team-a");
    }

    @AfterEach
    void clearWorkspace() {
        AuthTokenRequestContext.clear();
    }


    @Mock
    private SignalDashboardDao signalDashboardDao;

    @Mock
    private NativeDashboardMetricService nativeMetrics;

    @Spy
    private PersesDashboardDocumentValidator validator = new PersesDashboardDocumentValidator();

    @Mock
    private org.apache.hertzbeat.manager.service.dashboard.DashboardHttpActions httpActions;

    @InjectMocks
    private SignalDashboardServiceImpl signalDashboardService;

    @Test
    void missingOwnerCannotBeClaimedOverwrittenOrDeleted() {
        for (String owner : new String[] {null, "", " ", "team-b"}) {
            SignalDashboardEntity existing = currentBoard();
            existing.setWorkspaceId(owner);
            when(signalDashboardDao.findByDashboardKey("empty")).thenReturn(Optional.of(existing));
            SignalDashboard request = documentRequest();
            request.setRevision(0L);
            assertThrows(SignalDashboardConflictException.class,
                    () -> signalDashboardService.upsertSignalDashboard("original", request));
            assertThrows(SignalDashboardConflictException.class,
                    () -> signalDashboardService.deleteSignalDashboard("original", "empty", 0));
        }
        verify(signalDashboardDao, never()).saveAndFlush(any());
        verify(signalDashboardDao, never()).delete(any());
    }

    @Test
    void otherWorkspaceCannotDeleteEvenWithTheCorrectRevision() {
        var other = SignalDashboardEntity.builder().dashboardKey("hidden").workspaceId("other").revision(7L).build();
        when(signalDashboardDao.findByDashboardKey("hidden")).thenReturn(Optional.of(other));
        assertThrows(SignalDashboardConflictException.class, () -> signalDashboardService.deleteSignalDashboard("reader", "hidden", 7L));
        verify(signalDashboardDao, never()).delete(any());
    }

    @Test
    void listSignalDashboardsReturnsWorkspaceSharedDashboards() {
        SignalDashboardEntity entity = currentBoard();
        when(signalDashboardDao.findVisible("team-a")).thenReturn(List.of(entity));

        List<SignalDashboard> dashboards = signalDashboardService.listSignalDashboards("operator");

        assertEquals(1, dashboards.size());
        assertEquals("empty", dashboards.getFirst().getDashboardKey());
        assertEquals(PersesDashboardDocumentValidator.VERSION, dashboards.getFirst().getVersion());
        assertEquals(documentRequest().getDocument(), dashboards.getFirst().getDocument());
        assertEquals("workspace", dashboards.getFirst().getSharingScope());
        verify(signalDashboardDao).findVisible("team-a");
    }

    @Test
    void newKeyRequiresStandardDocument() {
        SignalDashboard request = SignalDashboard.builder().dashboardKey("missing").version(PersesDashboardDocumentValidator.VERSION).build();
        IllegalArgumentException exception = assertThrows(IllegalArgumentException.class,
                () -> signalDashboardService.upsertSignalDashboard("operator", request));
        assertEquals("signal_dashboard_document_required", exception.getMessage());
        verify(signalDashboardDao, never()).saveAndFlush(any());
    }

    @Test
    void upsertSignalDashboardUpdatesExistingDocumentWithoutChangingOwner() {
        SignalDashboardEntity existing = currentBoard();
        existing.setId(3L);
        existing.setWorkspaceId("team-a");
        when(signalDashboardDao.findByDashboardKey("empty")).thenReturn(Optional.of(existing));
        when(signalDashboardDao.saveAndFlush(any())).thenAnswer(invocation -> invocation.getArgument(0));
        SignalDashboard request = documentRequest();
        request.setDocument(JsonUtil.fromJsonQuietly(existing.getDocument().replace("Empty dashboard", "New title")));
        request.setRevision(0L);

        SignalDashboard saved = signalDashboardService.upsertSignalDashboard("operator", request);

        assertEquals(3L, saved.getId());
        assertEquals("New title", saved.getTitle());
        assertEquals(request.getDocument(), saved.getDocument());
        assertEquals(PersesDashboardDocumentValidator.VERSION, saved.getVersion());
        assertEquals("workspace", saved.getSharingScope());
        assertEquals("original", existing.getCreator());
        verify(nativeMetrics).authorizeDocument(request.getDocument(), true);
        verify(httpActions).authorizeDocument("team-a", request.getDocument());
    }

    @Test
    void upsertSignalDashboardRejectsInvalidKey() {
        SignalDashboard request = documentRequest();
        request.setDashboardKey("../invalid");
        assertThrows(IllegalArgumentException.class, () -> signalDashboardService.upsertSignalDashboard("operator", request));
        verifyNoMoreInteractions(signalDashboardDao);
    }

    @Test
    void upsertSignalDashboardRejectsMalformedDocument() {
        SignalDashboard request = documentRequest();
        request.setDocument(JsonUtil.fromJsonQuietly("{\"kind\":\"Dashboard\"}"));
        assertThrows(IllegalArgumentException.class, () -> signalDashboardService.upsertSignalDashboard("operator", request));
        verifyNoMoreInteractions(signalDashboardDao);
    }

    @Test
    void deleteSignalDashboardUsesSharedKey() {
        SignalDashboardEntity entity = SignalDashboardEntity.builder().workspaceId("team-a").dashboardKey("signals-overview").revision(0L).build();
        when(signalDashboardDao.findByDashboardKey("signals-overview")).thenReturn(Optional.of(entity));
        signalDashboardService.deleteSignalDashboard("operator", "signals-overview", 0);
        verify(signalDashboardDao).delete(entity);
        verify(signalDashboardDao).flush();
    }

    @Test
    void documentIsTheOnlyContentSourceAndDerivesMetadata() {
        SignalDashboard request = documentRequest();
        when(signalDashboardDao.saveAndFlush(any())).thenAnswer(invocation -> {
            SignalDashboardEntity entity = invocation.getArgument(0);
            assertNull(entity.getRevision());
            assertEquals("[]", entity.getLayout());
            assertEquals("[]", entity.getWidgets());
            entity.setRevision(0L);
            return entity;
        });
        SignalDashboard saved = signalDashboardService.upsertSignalDashboard("operator", request);
        assertEquals(request.getDocument(), saved.getDocument());
        assertEquals("Empty dashboard", saved.getTitle());
        assertEquals("a,b", saved.getTags());
        assertEquals(0L, saved.getRevision());
    }

    @Test
    void invalidDocumentAndConflictingMetadataDoNotReachRepository() {
        SignalDashboard request = documentRequest();
        request.setTitle("Different");
        assertThrows(IllegalArgumentException.class, () -> signalDashboardService.upsertSignalDashboard("operator", request));
        request.setTitle(null);
        request.setVersion("v2");
        assertThrows(IllegalArgumentException.class, () -> signalDashboardService.upsertSignalDashboard("operator", request));
        verifyNoMoreInteractions(signalDashboardDao);
    }

    @Test
    void staleOrMissingRevisionDoesNotMutateStoredDocument() {
        SignalDashboardEntity existing = currentBoard();
        existing.setRevision(4L);
        when(signalDashboardDao.findByDashboardKey("empty")).thenReturn(Optional.of(existing));
        for (Long revision : new Long[]{null, 0L, -1L}) {
            SignalDashboard request = documentRequest();
            request.setRevision(revision);
            assertThrows(SignalDashboardConflictException.class,
                    () -> signalDashboardService.upsertSignalDashboard("operator", request));
            assertEquals(documentRequest().getDocument().toString(), existing.getDocument());
        }
        verify(signalDashboardDao, never()).saveAndFlush(any());
    }

    @Test
    void creationWithRevisionCannotRecreateDeletedAsset() {
        SignalDashboard request = documentRequest();
        request.setRevision(0L);
        assertThrows(SignalDashboardConflictException.class,
                () -> signalDashboardService.upsertSignalDashboard("operator", request));
        verify(signalDashboardDao, never()).saveAndFlush(any());
    }

    @Test
    void refusesToConvertAnUndocumentedRowEvenWhenItsFragmentsAreEmpty() {
        SignalDashboardEntity existing = currentBoard();
        existing.setDocument(null);
        existing.setVersion("v1");
        when(signalDashboardDao.findByDashboardKey("empty")).thenReturn(Optional.of(existing));
        SignalDashboard request = documentRequest();
        request.setRevision(0L);
        assertThrows(IllegalArgumentException.class, () -> signalDashboardService.upsertSignalDashboard("operator", request));
        assertNull(existing.getDocument());
        verify(signalDashboardDao, never()).saveAndFlush(any());
    }

    @Test
    void refusesToRewriteAnUnknownVersion() {
        SignalDashboardEntity existing = currentBoard();
        existing.setVersion("other");
        when(signalDashboardDao.findByDashboardKey("empty")).thenReturn(Optional.of(existing));
        SignalDashboard request = documentRequest();
        request.setRevision(0L);
        assertThrows(IllegalArgumentException.class, () -> signalDashboardService.upsertSignalDashboard("operator", request));
        assertEquals("other", existing.getVersion());
        verify(signalDashboardDao, never()).saveAndFlush(any());
    }

    @Test
    void staleDeleteCannotRemoveNewerOrMissingRecord() {
        when(signalDashboardDao.findByDashboardKey("empty")).thenReturn(Optional.of(currentBoard()), Optional.empty());
        assertThrows(SignalDashboardConflictException.class, () -> signalDashboardService.deleteSignalDashboard("operator", "empty", 1));
        assertThrows(SignalDashboardConflictException.class, () -> signalDashboardService.deleteSignalDashboard("operator", "empty", 0));
        assertThrows(IllegalArgumentException.class, () -> signalDashboardService.deleteSignalDashboard("operator", "empty", -1));
        verify(signalDashboardDao, never()).delete(any());
    }

    private SignalDashboardEntity currentBoard() {
        return SignalDashboardEntity.builder().workspaceId("team-a").dashboardKey("empty").creator("original").title("Empty dashboard")
                .description("").tags("a,b").layout("[]").widgets("[]").version(PersesDashboardDocumentValidator.VERSION)
                .document(documentRequest().getDocument().toString()).revision(0L).build();
    }

    private SignalDashboard documentRequest() {
        return SignalDashboard.builder().dashboardKey("empty").version(PersesDashboardDocumentValidator.VERSION)
                .document(JsonUtil.fromJsonQuietly("""
                        {"kind":"Dashboard","metadata":{"name":"empty","project":"hertzbeat","tags":["a","b"]},
                        "spec":{"display":{"name":"Empty dashboard","description":""},"duration":"30m","variables":[],
                        "panels":{},"layouts":[{"kind":"Grid","spec":{"items":[]}}]}}
                        """)).build();
    }
}
