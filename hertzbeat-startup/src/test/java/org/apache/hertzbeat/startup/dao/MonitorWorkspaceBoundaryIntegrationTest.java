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

package org.apache.hertzbeat.startup.dao;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.annotation.Resource;
import java.util.List;
import java.util.Set;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.manager.MonitorBind;
import org.apache.hertzbeat.common.entity.manager.Param;
import org.apache.hertzbeat.common.entity.manager.SignalDashboardEntity;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.manager.controller.MonitorController;
import org.apache.hertzbeat.manager.controller.MonitorsController;
import org.apache.hertzbeat.manager.dao.MonitorBindDao;
import org.apache.hertzbeat.manager.dao.MonitorDao;
import org.apache.hertzbeat.manager.dao.ParamDao;
import org.apache.hertzbeat.manager.dao.SignalDashboardDao;
import org.apache.hertzbeat.manager.service.MonitorService;
import org.apache.hertzbeat.startup.AbstractSpringIntegrationTest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageRequest;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Transactional;

/** Exercise the management handlers and persistence in the same rollback-only transaction. */
@Transactional
class MonitorWorkspaceBoundaryIntegrationTest extends AbstractSpringIntegrationTest {

    @Resource
    private MonitorDao monitors;
    @Resource
    private ParamDao params;
    @Resource
    private MonitorBindDao binds;
    @Resource
    private SignalDashboardDao dashboards;
    @Resource
    private MonitorService service;
    @Resource
    private MonitorController monitorController;
    @Resource
    private MonitorsController monitorsController;
    private MockMvc mvc;

    @BeforeEach
    void prepare() {
        AuthTokenRequestContext.bindWorkspaceId("right");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("left");
        mvc = MockMvcBuilders.standaloneSetup(monitorController, monitorsController).build();
        monitors.saveAllAndFlush(List.of(monitor(901L, "left"), monitor(902L, "right"), monitor(903L, null)));
    }

    @AfterEach
    void clear() {
        AuthTokenRequestContext.clear();
    }

    private Monitor monitor(long id, String workspace) {
        return Monitor.builder().id(id).name("scope-" + id).workspaceId(workspace).app("jvm")
                .instance("fixture.invalid:1234").intervals(60).status(CommonConstants.MONITOR_PAUSED_CODE).build();
    }

    @Test
    void filtersBeforePagingAndCannotReadOrInvestigateAnotherWorkspace() throws Exception {
        mvc.perform(get("/api/monitors").param("ids", "901,902,903").param("pageSize", "1").param("search", "scope-"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].name").value("scope-901"));
        mvc.perform(get("/api/monitors/jvm")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1));
        mvc.perform(get("/api/monitor/901")).andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value((int) CommonConstants.SUCCESS_CODE));
        mvc.perform(get("/api/monitor/901/investigation").param("start", "1000").param("end", "2000"))
                .andExpect(jsonPath("$.code").value((int) CommonConstants.SUCCESS_CODE));
        for (long id : List.of(902L, 903L, 904L)) {
            mvc.perform(get("/api/monitor/{id}", id))
                    .andExpect(jsonPath("$.code").value((int) CommonConstants.MONITOR_NOT_EXIST_CODE));
            mvc.perform(get("/api/monitor").param("id", Long.toString(id)))
                    .andExpect(jsonPath("$.code").value((int) CommonConstants.MONITOR_NOT_EXIST_CODE));
            mvc.perform(get("/api/monitor/{id}/investigation", id).param("start", "1000").param("end", "2000"))
                    .andExpect(jsonPath("$.code").value((int) CommonConstants.MONITOR_NOT_EXIST_CODE));
            assertNull(service.getMonitorDtoForExport(id));
        }
    }

    @Test
    void idOnlyDeletesCannotAffectOtherWorkspaces() throws Exception {
        mvc.perform(delete("/api/monitor/902")).andExpect(status().isOk());
        mvc.perform(delete("/api/monitor").param("id", "903")).andExpect(status().isOk());
        assertTrue(monitors.existsById(902L));
        assertTrue(monitors.existsById(903L));
        mvc.perform(delete("/api/monitor/901")).andExpect(status().isOk());
        assertFalse(monitors.existsById(901L));
    }

    @Test
    void rejectsMixedAndExpandedBatchesBeforeMutatingAnyMember() {
        assertThrows(IllegalArgumentException.class, () -> service.modifyMonitor(monitor(902L, "left"), List.of(), null, null));
        assertThrows(IllegalArgumentException.class, () -> service.deleteMonitors(Set.of(901L, 902L)));
        assertThrows(IllegalArgumentException.class, () -> service.cancelManageMonitors(Set.of(901L, 902L)));
        assertThrows(IllegalArgumentException.class, () -> service.enableManageMonitors(Set.of(901L, 902L)));
        binds.saveAndFlush(MonitorBind.builder().bizId(901L).monitorId(902L).keyStr("foreign").build());
        assertThrows(IllegalArgumentException.class, () -> service.deleteMonitors(Set.of(901L)));
        assertThrows(IllegalArgumentException.class, () -> service.cancelManageMonitors(Set.of(901L)));
        assertThrows(IllegalArgumentException.class, () -> service.enableManageMonitors(Set.of(901L)));
        assertTrue(monitors.existsById(901L));
        assertEquals("right", monitors.findById(902L).orElseThrow().getWorkspaceId());
    }

    @Test
    void localMonitorCannotClaimAnotherMonitorsParameter() {
        Param foreign = params.saveAndFlush(Param.builder().monitorId(902L).field("host").paramValue("foreign.invalid").build());
        Param submitted = Param.builder().id(foreign.getId()).monitorId(902L).field("host").paramValue("local.invalid").build();
        assertThrows(IllegalArgumentException.class, () -> service.modifyMonitor(
                monitor(901L, "left"), List.of(submitted), null, null));

        assertTrue(params.findParamsByMonitorId(901L).isEmpty());
        assertEquals("foreign.invalid", params.findParamsByMonitorId(902L).getFirst().getParamValue());
        assertEquals("fixture.invalid:1234", monitors.findById(901L).orElseThrow().getInstance());
    }

    @Test
    void noWorkspaceNeverMeansEveryWorkspaceOrUnassignedRows() {
        AuthTokenRequestContext.clear();
        assertThrows(IllegalArgumentException.class, () -> service.getMonitor(901L));
        assertThrows(IllegalArgumentException.class, () -> service.getMonitor(903L));
        assertThrows(IllegalArgumentException.class, () -> service.getMonitors(null, null, null, null, null, null, 0, 5, null));
        assertThrows(IllegalArgumentException.class, () -> service.deleteMonitor(903L));
        assertTrue(monitors.existsById(903L));
    }

    @Test
    void bothDashboardQueriesExcludeUnownedAndForeignRows() {
        dashboards.saveAllAndFlush(List.of(board("mine", "left"), board("other", "right"), board("unowned", null), board("blank", " ")));
        assertEquals(List.of("mine"), dashboards.findVisible("left").stream().map(SignalDashboardEntity::getDashboardKey).toList());
        var slice = dashboards.findVisible("left", PageRequest.of(0, 1));
        assertFalse(slice.hasNext());
        assertEquals("mine", slice.getContent().getFirst().getDashboardKey());
        assertTrue(dashboards.findVisible(null).isEmpty());
        assertTrue(dashboards.findVisible(" ").isEmpty());
        assertTrue(dashboards.findVisible("LEFT").isEmpty());
    }

    private SignalDashboardEntity board(String key, String workspace) {
        return SignalDashboardEntity.builder().creator("operator").dashboardKey(key).workspaceId(workspace)
                .title(key).layout("[]").widgets("[]").build();
    }
}
