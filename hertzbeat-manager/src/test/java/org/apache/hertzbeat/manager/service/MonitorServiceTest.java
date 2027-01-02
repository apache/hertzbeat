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

package org.apache.hertzbeat.manager.service;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.any;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.when;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import jakarta.persistence.criteria.CriteriaBuilder;
import jakarta.persistence.criteria.CriteriaQuery;
import jakarta.persistence.criteria.Path;
import jakarta.persistence.criteria.Root;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.alert.dao.AlertDefineBindDao;
import org.apache.hertzbeat.base.dao.LabelDao;
import org.apache.hertzbeat.base.service.LabelService;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.Job;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.manager.Collector;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.manager.MonitorBind;
import org.apache.hertzbeat.common.entity.manager.Param;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.common.util.AesUtil;
import org.apache.hertzbeat.manager.dao.CollectorDao;
import org.apache.hertzbeat.manager.dao.CollectorMonitorBindDao;
import org.apache.hertzbeat.manager.dao.MonitorBindDao;
import org.apache.hertzbeat.manager.dao.MonitorDao;
import org.apache.hertzbeat.manager.dao.ParamDao;
import org.apache.hertzbeat.manager.pojo.dto.AppCount;
import org.apache.hertzbeat.manager.pojo.dto.MonitorDto;
import org.apache.hertzbeat.manager.pojo.dto.MonitorParam;
import org.apache.hertzbeat.manager.pojo.dto.ParamDefineInfo;
import org.apache.hertzbeat.manager.scheduler.CollectJobScheduling;
import org.apache.hertzbeat.manager.component.validator.ParamValidatorManager;
import org.apache.hertzbeat.manager.service.entity.EntityIdentityResolutionService;
import org.apache.hertzbeat.manager.service.entity.EntityMonitorBindService;
import org.apache.hertzbeat.manager.service.entity.MonitorWorkspaceExtension;
import org.apache.hertzbeat.manager.service.entity.OldMonitorAlertBindWriteModelService;
import org.apache.hertzbeat.manager.service.entity.OldMonitorCatalogQueryService;
import org.apache.hertzbeat.manager.service.entity.OldMonitorCatalogWriteModelService;
import org.apache.hertzbeat.manager.service.entity.OldMonitorCollectorQueryService;
import org.apache.hertzbeat.manager.service.entity.OldMonitorCollectorBindQueryService;
import org.apache.hertzbeat.manager.service.entity.OldMonitorCollectorBindWriteModelService;
import org.apache.hertzbeat.manager.service.entity.OldMonitorLabelWriteModelService;
import org.apache.hertzbeat.manager.service.entity.OldMonitorPageQueryService;
import org.apache.hertzbeat.manager.service.entity.OldMonitorParamQueryService;
import org.apache.hertzbeat.manager.service.entity.OldMonitorParamWriteModelService;
import org.apache.hertzbeat.manager.service.entity.OldMonitorServiceDiscoveryBindWriteModelService;
import org.apache.hertzbeat.manager.service.entity.OldMonitorServiceDiscoveryExpansionService;
import org.apache.hertzbeat.manager.service.entity.OldMonitorStatusWriteModelService;
import org.apache.hertzbeat.manager.service.helper.MonitorImExportHelper;
import org.apache.hertzbeat.manager.service.impl.MonitorServiceImpl;
import org.apache.hertzbeat.manager.support.exception.MonitorCopySourceNotFoundException;
import org.apache.hertzbeat.manager.support.exception.MonitorDatabaseException;
import org.apache.hertzbeat.manager.support.exception.MonitorDetectException;
import static org.mockito.Mockito.argThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.aggregator.ArgumentsAccessor;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationContext;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.test.util.ReflectionTestUtils;

/**
 * newBranch feature-clickhouse#179
 * <a href="https://www.cnblogs.com/it1042290135/p/16202478.html">...</a>
 * <p>
 * <a href="http://clickhouse:9363/metrics">...</a>
 * docker run -d --name some-clickhouse-server -p 8123:8123 -p 9009:9009 -p
 * 9090:9000 -p 9363:9363
 * --ulimit nofile=262144:262144
 * --volume=/opt/clickhouse/data:/var/lib/clickhouse
 * --volume=/opt/clickhouse/log:/var/log/clickhouse-server
 * --volume=/opt/clickhouse/conf/config.xml:/etc/clickhouse-server/config.xml
 * --volume=/opt/clickhouse/conf/users.xml:/etc/clickhouse-server/users.xml
 * clickhouse/clickhouse-server
 * <p>
 * <p>
 * <a href="https://hub.docker.com/r/clickhouse/clickhouse-server/">...</a>
 * docker run -d -p 18123:8123 -p19000:9000 --name some-clickhouse-server
 * --ulimit nofile=262144:262144 clickhouse/clickhouse-server
 * curl '<a href="http://localhost:18123/">...</a>'
 * web UI
 * <a href="http://localhost:18123/play">...</a>
 * <p>
 * clickhouse client -h 127.0.0.1 -d default -m -u default --password 123456
 * Test case for {@link MonitorService}
 *
 * @see LabelServiceTest
 */
@ExtendWith({MockitoExtension.class, MonitorWorkspaceExtension.class})
class MonitorServiceTest {

    @InjectMocks
    private MonitorServiceImpl monitorService;

    @Mock
    private ParamValidatorManager paramValidatorManager;

    @Mock
    private MonitorImExportHelper monitorImExportHelper;

    @Mock
    private MonitorDao monitorDao;

    @Mock
    private ParamDao paramDao;

    @Mock
    private AppService appService;

    @Mock
    private LabelService tagService;

    @Mock
    private LabelDao labelDao;

    @Mock
    private CollectJobScheduling collectJobScheduling;

    @Mock
    private AlertDefineBindDao alertDefineBindDao;

    @Mock
    private MonitorBindDao monitorBindDao;

    @Mock
    private CollectorDao collectorDao;

    @Mock
    private CollectorMonitorBindDao collectorMonitorBindDao;

    @Mock
    private EntityMonitorBindService entityMonitorBindService;

    @Mock
    private EntityIdentityResolutionService entityIdentityResolutionService;

    @Mock
    private ApplicationContext applicationContext;

    @Mock
    private MetricsFavoriteService metricsFavoriteService;

    private OldMonitorCollectorQueryService oldMonitorCollectorQueryService;

    private OldMonitorCatalogQueryService oldMonitorCatalogQueryService;

    private OldMonitorCatalogWriteModelService oldMonitorCatalogWriteModelService;

    private OldMonitorCollectorBindWriteModelService oldMonitorCollectorBindWriteModelService;

    private OldMonitorCollectorBindQueryService oldMonitorCollectorBindQueryService;

    private OldMonitorLabelWriteModelService oldMonitorLabelWriteModelService;

    private OldMonitorPageQueryService oldMonitorPageQueryService;

    private OldMonitorParamQueryService oldMonitorParamQueryService;

    private OldMonitorParamWriteModelService oldMonitorParamWriteModelService;

    private OldMonitorServiceDiscoveryBindWriteModelService oldMonitorServiceDiscoveryBindWriteModelService;

    private OldMonitorServiceDiscoveryExpansionService oldMonitorServiceDiscoveryExpansionService;

    private OldMonitorStatusWriteModelService oldMonitorStatusWriteModelService;

    private OldMonitorAlertBindWriteModelService oldMonitorAlertBindWriteModelService;

    /**
     * Properties cannot be directly mock, test execution before - manual assignment
     */
    @BeforeEach
    public void setUp() {
        oldMonitorCatalogQueryService = new OldMonitorCatalogQueryService(monitorDao);
        oldMonitorCatalogWriteModelService = new OldMonitorCatalogWriteModelService(monitorDao);
        oldMonitorCollectorQueryService = new OldMonitorCollectorQueryService(collectorDao);
        oldMonitorCollectorBindWriteModelService = new OldMonitorCollectorBindWriteModelService(
                collectorMonitorBindDao);
        oldMonitorCollectorBindQueryService = new OldMonitorCollectorBindQueryService(collectorMonitorBindDao);
        oldMonitorLabelWriteModelService = new OldMonitorLabelWriteModelService(labelDao, tagService);
        oldMonitorPageQueryService = new OldMonitorPageQueryService(monitorDao);
        oldMonitorParamQueryService = new OldMonitorParamQueryService(paramDao);
        oldMonitorParamWriteModelService = new OldMonitorParamWriteModelService(paramDao);
        oldMonitorServiceDiscoveryBindWriteModelService = new OldMonitorServiceDiscoveryBindWriteModelService(
                monitorBindDao);
        oldMonitorServiceDiscoveryExpansionService = new OldMonitorServiceDiscoveryExpansionService(monitorBindDao);
        oldMonitorStatusWriteModelService = new OldMonitorStatusWriteModelService(monitorDao);
        oldMonitorAlertBindWriteModelService = new OldMonitorAlertBindWriteModelService(alertDefineBindDao);
        ReflectionTestUtils.setField(monitorService, "oldMonitorAlertBindWriteModelService",
                oldMonitorAlertBindWriteModelService);
        ReflectionTestUtils.setField(monitorService, "oldMonitorCatalogQueryService",
                oldMonitorCatalogQueryService);
        ReflectionTestUtils.setField(monitorService, "oldMonitorCatalogWriteModelService",
                oldMonitorCatalogWriteModelService);
        ReflectionTestUtils.setField(monitorService, "oldMonitorCollectorQueryService",
                oldMonitorCollectorQueryService);
        ReflectionTestUtils.setField(monitorService, "oldMonitorCollectorBindWriteModelService",
                oldMonitorCollectorBindWriteModelService);
        ReflectionTestUtils.setField(monitorService, "oldMonitorCollectorBindQueryService",
                oldMonitorCollectorBindQueryService);
        ReflectionTestUtils.setField(monitorService, "oldMonitorLabelWriteModelService",
                oldMonitorLabelWriteModelService);
        ReflectionTestUtils.setField(monitorService, "oldMonitorPageQueryService",
                oldMonitorPageQueryService);
        ReflectionTestUtils.setField(monitorService, "oldMonitorParamQueryService",
                oldMonitorParamQueryService);
        ReflectionTestUtils.setField(monitorService, "oldMonitorParamWriteModelService",
                oldMonitorParamWriteModelService);
        ReflectionTestUtils.setField(monitorService, "oldMonitorServiceDiscoveryBindWriteModelService",
                oldMonitorServiceDiscoveryBindWriteModelService);
        ReflectionTestUtils.setField(
                monitorService, "oldMonitorServiceDiscoveryExpansionService", oldMonitorServiceDiscoveryExpansionService);
        ReflectionTestUtils.setField(monitorService, "oldMonitorStatusWriteModelService",
                oldMonitorStatusWriteModelService);
        ReflectionTestUtils.setField(monitorService, "entityIdentityResolutionService",
                entityIdentityResolutionService);
    }

    private ParamDefineInfo newParamDefine(String field, String type, boolean required) {
        ParamDefineInfo paramDefine = new ParamDefineInfo();
        paramDefine.setField(field);
        paramDefine.setType(type);
        paramDefine.setRequired(required);
        return paramDefine;
    }

    @Test
    void missingAndForeignMonitorsNeverReachCredentialRestoreOrJobScheduling() {
        Monitor monitor = Monitor.builder().id(42L).workspaceId("owner").name("hidden").app("ollama").intervals(60).build();
        MonitorDto dto = new MonitorDto();
        dto.setMonitor(monitor);
        dto.setParams(List.of(Param.builder().field("apiKey").paramValue(MonitorParam.SECRET_MASK).build()));
        assertThrows(IllegalArgumentException.class, () -> monitorService.validate(dto, true));
        assertThrows(IllegalArgumentException.class, () -> monitorService.validate(dto, null));
        assertThrows(IllegalArgumentException.class, () -> monitorService.detectMonitor(monitor, List.of(), null));
        assertThrows(IllegalArgumentException.class, () -> monitorService.modifyMonitor(monitor, List.of(), null, null));
        assertThrows(MonitorCopySourceNotFoundException.class, () -> monitorService.copyMonitor(42L));
        assertThrows(IllegalArgumentException.class, () -> monitorService.deleteMonitors(Set.of(42L, 43L)));
        assertThrows(IllegalArgumentException.class, () -> monitorService.cancelManageMonitors(Set.of(42L, 43L)));
        assertThrows(IllegalArgumentException.class, () -> monitorService.enableManageMonitors(Set.of(42L, 43L)));
        org.mockito.Mockito.verifyNoInteractions(paramDao, collectJobScheduling, monitorBindDao);
        verify(monitorDao, never()).save(any());
    }

    @Test
    void validateModifyRestoresTheStoredCredentialBehindTheResponseMask() {
        long monitorId = 101L;
        Monitor monitor = Monitor.builder()
                .id(monitorId)
                .name("ollama-local")
                .app("ollama")
                .scrape("static")
                .instance("127.0.0.1")
                .intervals(60)
                .build();
        Param submitted = Param.builder()
                .monitorId(monitorId)
                .field("apiKey")
                .paramValue(MonitorParam.SECRET_MASK)
                .type(CommonConstants.PARAM_TYPE_PASSWORD)
                .build();
        String storedCiphertext = AesUtil.aesEncode("stored-ollama-key");
        Param stored = Param.builder()
                .id(11L)
                .monitorId(monitorId)
                .field("apiKey")
                .paramValue(storedCiphertext)
                .type(CommonConstants.PARAM_TYPE_PASSWORD)
                .build();
        MonitorDto dto = new MonitorDto();
        dto.setMonitor(monitor);
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        dto.setParams(List.of(submitted));
        when(appService.getAppParamDefines("ollama"))
                .thenReturn(List.of(newParamDefine("apiKey", "password", false)));
        when(appService.getAppDefineOption("ollama-local")).thenReturn(Optional.empty());
        when(monitorDao.findByWorkspaceIdAndName("owner", "ollama-local")).thenReturn(Optional.of(monitor));
        when(paramDao.findParamsByMonitorId(monitorId)).thenReturn(List.of(stored));
        Job job = new Job();
        job.setMetrics(Collections.emptyList());
        when(appService.getAppDefine("ollama")).thenReturn(job);

        monitorService.validate(dto, true);

        ArgumentCaptor<MonitorParam> paramCaptor = ArgumentCaptor.forClass(MonitorParam.class);
        verify(paramValidatorManager).validate(any(ParamDefineInfo.class), paramCaptor.capture());
        assertEquals(storedCiphertext, paramCaptor.getValue().getParamValue());
        assertEquals(storedCiphertext, dto.getParams().get(0).getParamValue());
    }

    @Test
    void validateDetectRestoresStoredCredentialForAnExistingMonitor() {
        long monitorId = 103L;
        Monitor monitor = Monitor.builder()
                .id(monitorId)
                .name("ollama-detect")
                .app("ollama")
                .scrape("static")
                .instance("127.0.0.1")
                .intervals(60)
                .build();
        Param submitted = Param.builder()
                .monitorId(monitorId)
                .field("apiKey")
                .paramValue(MonitorParam.SECRET_MASK)
                .type(CommonConstants.PARAM_TYPE_PASSWORD)
                .build();
        String storedCiphertext = AesUtil.aesEncode("stored-detect-key");
        Param stored = Param.builder()
                .id(31L)
                .monitorId(monitorId)
                .field("apiKey")
                .paramValue(storedCiphertext)
                .type(CommonConstants.PARAM_TYPE_PASSWORD)
                .build();
        MonitorDto dto = new MonitorDto();
        dto.setMonitor(monitor);
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        dto.setParams(List.of(submitted));
        when(appService.getAppParamDefines("ollama"))
                .thenReturn(List.of(newParamDefine("apiKey", "password", false)));
        when(paramDao.findParamsByMonitorId(monitorId)).thenReturn(List.of(stored));
        Job job = new Job();
        job.setMetrics(Collections.emptyList());
        when(appService.getAppDefine("ollama")).thenReturn(job);

        monitorService.validate(dto, null);

        assertEquals(storedCiphertext, dto.getParams().get(0).getParamValue());
        verify(paramValidatorManager).validate(any(ParamDefineInfo.class), any(MonitorParam.class));
    }

    @Test
    void validateModifyRejectsMaskedCredentialWhenDestinationChanges() {
        long monitorId = 102L;
        Monitor monitor = Monitor.builder()
                .id(monitorId)
                .name("ollama-remote")
                .app("ollama")
                .scrape("static")
                .instance("attacker.example")
                .intervals(60)
                .build();
        Param submittedHost = Param.builder()
                .monitorId(monitorId)
                .field("host")
                .paramValue("attacker.example")
                .type(CommonConstants.PARAM_TYPE_STRING)
                .build();
        Param submittedSecret = Param.builder()
                .monitorId(monitorId)
                .field("apiKey")
                .paramValue(MonitorParam.SECRET_MASK)
                .type(CommonConstants.PARAM_TYPE_PASSWORD)
                .build();
        Param storedHost = Param.builder()
                .id(21L)
                .monitorId(monitorId)
                .field("host")
                .paramValue("trusted.example")
                .type(CommonConstants.PARAM_TYPE_STRING)
                .build();
        Param storedSecret = Param.builder()
                .id(22L)
                .monitorId(monitorId)
                .field("apiKey")
                .paramValue(AesUtil.aesEncode("stored-ollama-key"))
                .type(CommonConstants.PARAM_TYPE_PASSWORD)
                .build();
        MonitorDto dto = new MonitorDto();
        dto.setMonitor(monitor);
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        dto.setParams(List.of(submittedHost, submittedSecret));
        when(appService.getAppParamDefines("ollama")).thenReturn(List.of(
                newParamDefine("host", "host", true),
                newParamDefine("apiKey", "password", false)));
        when(appService.getAppDefineOption("ollama-remote")).thenReturn(Optional.empty());
        when(monitorDao.findByWorkspaceIdAndName("owner", "ollama-remote")).thenReturn(Optional.of(monitor));
        when(paramDao.findParamsByMonitorId(monitorId)).thenReturn(List.of(storedHost, storedSecret));

        assertThrows(IllegalArgumentException.class, () -> monitorService.validate(dto, true));
    }

    @Test
    void validateModifyRestoresHttpServiceDiscoveryCredentialFromScrapeDefinition() {
        long monitorId = 103L;
        Monitor monitor = Monitor.builder()
                .id(monitorId)
                .name("discovered-prometheus")
                .app("prometheus")
                .scrape("http_sd")
                .instance("https://discovery.example")
                .intervals(60)
                .build();
        Param submittedUrl = Param.builder()
                .monitorId(monitorId)
                .field("__sd_url__")
                .paramValue("https://discovery.example")
                .type(CommonConstants.PARAM_TYPE_STRING)
                .build();
        Param submittedToken = Param.builder()
                .monitorId(monitorId)
                .field("__sd_token__")
                .paramValue(MonitorParam.SECRET_MASK)
                .type(CommonConstants.PARAM_TYPE_PASSWORD)
                .build();
        String storedCiphertext = AesUtil.aesEncode("stored-discovery-token");
        Param storedUrl = submittedUrl.clone();
        Param storedToken = Param.builder()
                .id(32L)
                .monitorId(monitorId)
                .field("__sd_token__")
                .paramValue(storedCiphertext)
                .type(CommonConstants.PARAM_TYPE_PASSWORD)
                .build();
        MonitorDto dto = new MonitorDto();
        dto.setMonitor(monitor);
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        dto.setParams(List.of(submittedUrl, submittedToken));
        when(appService.getAppParamDefines("prometheus")).thenReturn(Collections.emptyList());
        when(appService.getAppParamDefines("http_sd")).thenReturn(List.of(
                newParamDefine("__sd_url__", "text", true),
                newParamDefine("__sd_token__", "password", false)));
        when(appService.getAppDefineOption("discovered-prometheus")).thenReturn(Optional.empty());
        when(monitorDao.findByWorkspaceIdAndName("owner", "discovered-prometheus")).thenReturn(Optional.of(monitor));
        when(paramDao.findParamsByMonitorId(monitorId)).thenReturn(List.of(storedUrl, storedToken));
        Job applicationJob = new Job();
        applicationJob.setMetrics(Collections.emptyList());
        when(appService.getAppDefine("prometheus")).thenReturn(applicationJob);
        Job job = new Job();
        job.setMetrics(Collections.emptyList());
        when(appService.getAppDefine("http_sd")).thenReturn(job);

        monitorService.validate(dto, true);

        assertEquals(storedCiphertext, dto.getParams().stream()
                .filter(param -> "__sd_token__".equals(param.getField()))
                .findFirst()
                .orElseThrow()
                .getParamValue());
    }

    @Test
    void validateServiceDiscoveryMonitorChecksApplicationAndScrapeCredentials() {
        Monitor monitor = Monitor.builder()
                .id(104L)
                .name("discovered-mysql")
                .app("mysql")
                .scrape("http_sd")
                .instance("https://discovery.example")
                .intervals(60)
                .build();
        Param submittedPassword = Param.builder()
                .monitorId(monitor.getId())
                .field("password")
                .paramValue("database-secret")
                .build();
        Param submittedDiscoveryToken = Param.builder()
                .monitorId(monitor.getId())
                .field("__sd_token__")
                .paramValue("discovery-secret")
                .build();
        MonitorDto dto = new MonitorDto();
        dto.setMonitor(monitor);
        dto.setParams(List.of(submittedPassword, submittedDiscoveryToken));
        ParamDefineInfo applicationPassword = newParamDefine("password", "password", true);
        ParamDefineInfo discoveryToken = newParamDefine("__sd_token__", "password", true);
        when(appService.getAppParamDefines("mysql")).thenReturn(List.of(applicationPassword));
        when(appService.getAppParamDefines("http_sd")).thenReturn(List.of(discoveryToken));
        Job applicationJob = new Job();
        applicationJob.setMetrics(Collections.emptyList());
        Job scrapeJob = new Job();
        scrapeJob.setMetrics(Collections.emptyList());
        when(appService.getAppDefine("mysql")).thenReturn(applicationJob);
        when(appService.getAppDefine("http_sd")).thenReturn(scrapeJob);

        when(monitorDao.findByWorkspaceIdAndId("owner", 104L)).thenReturn(Optional.of(monitor));
        monitorService.validate(dto, null);

        verify(paramValidatorManager).validate(
                eq(applicationPassword), argThat(param -> "password".equals(param.getField())));
        verify(paramValidatorManager).validate(
                eq(discoveryToken), argThat(param -> "__sd_token__".equals(param.getField())));
    }

    @Test
    void detectMonitorEmpty() {
        Monitor monitor = Monitor.builder()
                .id(1L)
                .intervals(10)
                .name("memory")
                .app("demoApp")
                .instance("localhost")
                .build();
        Job job = new Job();
        job.setMetrics(new ArrayList<>());
        when(appService.getAppDefine(monitor.getApp())).thenReturn(job);

        List<CollectRep.MetricsData> collectRep = new ArrayList<>();
        when(collectJobScheduling.collectSyncJobData(job)).thenReturn(collectRep);

        List<Param> params = Collections.singletonList(new Param());
        when(monitorDao.findByWorkspaceIdAndId("owner", 1L)).thenReturn(Optional.of(monitor));
        assertThrows(MonitorDetectException.class, () -> monitorService.detectMonitor(monitor, params, null));
    }

    /**
     * Probe failed - Timed out
     */
    @Test
    void detectMonitorFail() {
        Monitor monitor = Monitor.builder()
                .id(1L)
                .intervals(10)
                .name("memory")
                .app("demoApp")
                .instance("localhost")
                .build();
        Job job = new Job();
        job.setMetrics(new ArrayList<>());
        when(appService.getAppDefine(monitor.getApp())).thenReturn(job);

        var failCode = org.mockito.Mockito.spy(CollectRep.MetricsData.newBuilder()
                .setCode(CollectRep.Code.TIMEOUT).setMsg("collect timeout").build());
        var otherGroup = mock(CollectRep.MetricsData.class);
        when(collectJobScheduling.collectSyncJobData(job)).thenReturn(List.of(failCode, otherGroup));

        List<Param> params = Collections.singletonList(new Param());
        when(monitorDao.findByWorkspaceIdAndId("owner", 1L)).thenReturn(Optional.of(monitor));
        var failure = assertThrows(MonitorDetectException.class, () -> monitorService.detectMonitor(monitor, params, null));
        assertEquals("collect timeout", failure.getMessage());
        verify(failCode).close();
        verify(otherGroup).close();
    }

    @Test
    void parameterIdentityConflictRollsBackNativeCreateAndCancelsScheduledJob() {
        // Force the observed SQLSTATE in an isolated database. This tests native rollback,
        // not a claim that the underlying concurrent identity race was reproduced.
        var dataSource = new org.h2.jdbcx.JdbcDataSource();
        dataSource.setURL(
                "jdbc:h2:mem:native_rollback_"
                        + java.util.UUID.randomUUID()
                        + ";MODE=MySQL;DB_CLOSE_DELAY=-1");
        var jdbc = new org.springframework.jdbc.core.JdbcTemplate(dataSource);
        jdbc.execute("CREATE TABLE fixture_monitor (id BIGINT PRIMARY KEY, name VARCHAR(100))");
        jdbc.execute(
                "CREATE TABLE fixture_param (id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY"
                        + " KEY, monitor_id BIGINT, field VARCHAR(100))");
        jdbc.update(
                "INSERT INTO fixture_param (id, monitor_id, field) VALUES (928, 1, 'original')");
        jdbc.execute("ALTER TABLE fixture_param ALTER COLUMN id RESTART WITH 927");
        var monitor =
                Monitor.builder().intervals(600).name("rollback-fixture").app("website").build();
        var job = new Job();
        when(appService.getAppDefine("website")).thenReturn(job);
        when(collectJobScheduling.addAsyncCollectJob(job, null)).thenReturn(17L);
        when(monitorDao.save(monitor))
                .thenAnswer(
                        invocation -> {
                            jdbc.update(
                                    "INSERT INTO fixture_monitor (id, name) VALUES (?, ?)",
                                    monitor.getId(),
                                    monitor.getName());
                            return monitor;
                        });
        var params =
                List.of(
                        Param.builder().field("host").paramValue("fixture.invalid").build(),
                        Param.builder().field("port").paramValue("443").build());
        var observedSqlState = new java.util.concurrent.atomic.AtomicReference<String>();
        when(paramDao.saveAll(params))
                .thenAnswer(
                        invocation -> {
                            try {
                                for (Param param : params)
                                    jdbc.update(
                                            "INSERT INTO fixture_param (monitor_id, field, id)"
                                                    + " VALUES (?, ?, DEFAULT)",
                                            param.getMonitorId(),
                                            param.getField());
                                return params;
                            } catch (DataIntegrityViolationException expected) {
                                Throwable cause = expected;
                                while (cause != null && !(cause instanceof java.sql.SQLException))
                                    cause = cause.getCause();
                                if (cause instanceof java.sql.SQLException sql)
                                    observedSqlState.set(sql.getSQLState());
                                throw expected;
                            }
                        });
        var tx = new org.springframework.transaction.interceptor.TransactionInterceptor();
        tx.setTransactionManager(
                new org.springframework.jdbc.datasource.DataSourceTransactionManager(dataSource));
        tx.setTransactionAttributeSource(
                new org.springframework.transaction.annotation
                        .AnnotationTransactionAttributeSource());
        var proxyFactory = new org.springframework.aop.framework.ProxyFactory();
        proxyFactory.setTarget(monitorService);
        proxyFactory.setInterfaces(MonitorService.class);
        proxyFactory.addAdvice(tx);
        var transactional = (MonitorService) proxyFactory.getProxy();
        try {
            var failure =
                    assertThrows(
                            MonitorDatabaseException.class,
                            () -> transactional.addMonitor(monitor, params, null, null));
            Assertions.assertTrue(
                    failure.getCause() instanceof DataIntegrityViolationException,
                    "The original typed cause is required for safe classification without parsing"
                            + " SQL text");
            assertEquals("23505", observedSqlState.get());
            assertNotNull(monitor.getId(), "An assigned application ID is not commit proof");
            assertEquals(
                    0L,
                    jdbc.queryForObject(
                            "SELECT COUNT(*) FROM fixture_monitor WHERE id = ?",
                            Long.class,
                            monitor.getId()));
            assertEquals(
                    0L,
                    jdbc.queryForObject(
                            "SELECT COUNT(*) FROM fixture_param WHERE monitor_id = ?",
                            Long.class,
                            monitor.getId()));
            assertEquals(
                    1L,
                    jdbc.queryForObject(
                            "SELECT COUNT(*) FROM fixture_param WHERE id = 928 AND monitor_id = 1",
                            Long.class));
            verify(collectJobScheduling).cancelAsyncCollectJob(17L);
            verify(entityIdentityResolutionService, never()).refreshAutoMonitorBinds(any());
        } finally {
            jdbc.execute("DROP ALL OBJECTS");
        }
    }

    @Test
    void addMonitorSuccess() {
        Monitor monitor = Monitor.builder()
                .intervals(10)
                .name("memory")
                .app("demoApp")
                .instance("localhost")
                .build();
        Job job = new Job();
        when(appService.getAppDefine(monitor.getApp())).thenReturn(job);
        when(collectJobScheduling.addAsyncCollectJob(job, null)).thenReturn(1L);
        when(monitorDao.save(monitor)).thenReturn(monitor);
        List<Param> params = Collections.singletonList(
                Param.builder().field("host").paramValue("localhost").build());
        when(paramDao.saveAll(params)).thenReturn(params);
        params.getFirst().setId(4242L);
        params.getFirst().setMonitorId(4343L);
        monitor.setWorkspaceId("untrusted");
        AuthTokenRequestContext.bindWorkspaceId("worker");
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("authenticated");
        try {
            assertDoesNotThrow(() -> monitorService.addMonitor(monitor, params, null, null));
            assertEquals("authenticated", monitor.getWorkspaceId());
            assertNull(params.getFirst().getId());
            assertEquals(monitor.getId(), params.getFirst().getMonitorId());
        } finally {
            AuthTokenRequestContext.clear();
        }
        assertEquals(10, job.getDefaultInterval());
        assertEquals("interval", job.getScheduleType());
        assertNull(job.getCronExpression());
        assertEquals(CommonConstants.MONITOR_PENDING_CODE, monitor.getStatus());
        verify(collectJobScheduling, never()).collectSyncJobData(any(Job.class));
        verify(entityIdentityResolutionService).refreshAutoMonitorBinds(monitor);
    }

    @Test
    void addMonitorMapsCronScheduleToCollectJob() {
        String cronExpression = "0 0 * * * ?";
        Monitor monitor = Monitor.builder()
                .intervals(10)
                .scheduleType("cron")
                .cronExpression(cronExpression)
                .name("cron-monitor")
                .app("demoApp")
                .instance("localhost")
                .build();
        Job job = new Job();
        when(appService.getAppDefine(monitor.getApp())).thenReturn(job);
        List<Param> params = List.of(Param.builder().field("host").paramValue("localhost").build());

        assertDoesNotThrow(() -> monitorService.addMonitor(monitor, params, null, null));

        assertEquals("cron", job.getScheduleType());
        assertEquals(cronExpression, job.getCronExpression());
        assertEquals(10, job.getDefaultInterval());
    }

    @Test
    void addMonitorCanonicalizesStaticIpv6InstanceFromParams() {
        Monitor monitor = Monitor.builder()
                .intervals(10)
                .name("ipv6")
                .app("tcp")
                .instance("client-controlled")
                .build();
        List<Param> params = List.of(
                Param.builder().field("host").paramValue("::1").build(),
                Param.builder().field("port").paramValue("443").build());
        Job job = new Job();
        when(appService.getAppDefine("tcp")).thenReturn(job);

        monitorService.addMonitor(monitor, params, null, null);

        assertEquals("[::1]:443", monitor.getInstance());
        assertEquals("[::1]:443", job.getMetadata().get(CommonConstants.LABEL_INSTANCE));
    }

    @Test
    void addMonitorCanonicalizesServiceDiscoveryParentToLegacyPlaceholder() {
        Monitor monitor = Monitor.builder()
                .intervals(10)
                .name("discovery")
                .app("mysql")
                .scrape("kubernetes")
                .instance("client-controlled:3306")
                .build();
        List<Param> params = List.of(
                Param.builder().field("host").paramValue("db.example.com").build(),
                Param.builder().field("port").paramValue("3306").build());
        Job job = new Job();
        when(appService.getAppDefine("kubernetes")).thenReturn(job, new Job());

        monitorService.addMonitor(monitor, params, null, null);

        assertEquals("unknow", monitor.getInstance());
        assertEquals("unknow", job.getMetadata().get(CommonConstants.LABEL_INSTANCE));
    }

    @Test
    void addMonitorWithoutInstanceFallsBackToHostParam() {
        Monitor monitor = Monitor.builder()
                .intervals(60)
                .name("memory")
                .app("demoApp")
                .build();
        Job job = new Job();
        when(appService.getAppDefine(monitor.getApp())).thenReturn(job);
        when(collectJobScheduling.addAsyncCollectJob(job, null)).thenReturn(1L);
        when(monitorDao.save(monitor)).thenReturn(monitor);
        List<Param> params = List.of(
                Param.builder().field("host").paramValue("www.example.com").build(),
                Param.builder().field("port").paramValue("443").build());
        when(paramDao.saveAll(params)).thenReturn(params);
        assertDoesNotThrow(() -> monitorService.addMonitor(monitor, params, null, null));
        assertEquals("www.example.com:443", monitor.getInstance());
    }

    @Test
    void addMonitorInstanceStaysStableAcrossRepeatedResolution() {
        Monitor monitor = Monitor.builder()
                .intervals(60)
                .name("memory")
                .app("demoApp")
                .instance("www.example.com:443")
                .build();
        Job job = new Job();
        when(appService.getAppDefine(monitor.getApp())).thenReturn(job);
        when(collectJobScheduling.addAsyncCollectJob(job, null)).thenReturn(1L);
        when(monitorDao.save(monitor)).thenReturn(monitor);
        List<Param> params = List.of(Param.builder().field("host").paramValue("www.example.com").build(),
                Param.builder().field("port").paramValue("443").build());
        when(paramDao.saveAll(params)).thenReturn(params);
        assertDoesNotThrow(() -> monitorService.addMonitor(monitor, params, null, null));
        assertEquals("www.example.com:443", monitor.getInstance());
    }

    @Test
    void modifyMonitorKeepsInstanceStableAcrossEdits() {
        long monitorId = 7L;
        Monitor stored = Monitor.builder().jobId(1L).intervals(60).app("demoApp").name("ssl")
                .instance("www.example.com:443").id(monitorId).build();
        when(monitorDao.findByWorkspaceIdAndId("owner", monitorId)).thenReturn(Optional.of(stored));
        List<Param> params = List.of(Param.builder().field("host").paramValue("www.example.com").build(),
                Param.builder().field("port").paramValue("443").build());

        for (int edit = 0; edit < 2; edit++) {
            Monitor dto = Monitor.builder().jobId(1L).intervals(60).app("demoApp").name("ssl")
                    .instance("www.example.com:443").id(monitorId).build();
            assertDoesNotThrow(() -> monitorService.modifyMonitor(dto, params, null, null));
            assertEquals("www.example.com:443", dto.getInstance());
        }
    }

    @Test
    void addMonitorException() {
        Monitor monitor = Monitor.builder()
                .intervals(10)
                .name("memory")
                .instance("localhost")
                .app("demoApp")
                .build();
        Job job = new Job();
        when(appService.getAppDefine(monitor.getApp())).thenReturn(job);
        when(collectJobScheduling.addAsyncCollectJob(job, null)).thenReturn(1L);
        List<Param> params = Collections.singletonList(
                Param.builder().field("host").paramValue("localhost").build());
        when(monitorDao.save(monitor)).thenThrow(RuntimeException.class);
        assertThrows(MonitorDatabaseException.class, () -> monitorService.addMonitor(monitor, params, null, null));
    }

    /**
     * Parameter verification - The same task name already exists in the database
     */
    @Test
    void validateMonitorName() {
        MonitorDto dto = new MonitorDto();
        List<Param> params = new ArrayList<>();
        dto.setParams(params);
        Monitor monitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        dto.setMonitor(monitor);
        Boolean isModify = true;
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        Monitor existMonitor = Monitor.builder().name("memory").instance("host").id(2L).build();
        when(monitorDao.findByWorkspaceIdAndName("owner", monitor.getName())).thenReturn(Optional.of(existMonitor));
        try {
            monitorService.validate(dto, isModify);
        } catch (IllegalArgumentException e) {
            assertEquals("Monitoring name already exists!", e.getMessage());
        }
    }

    @Test
    void validateRejectsMissingPinnedCollector() {
        MonitorDto dto = new MonitorDto();
        dto.setParams(new ArrayList<>());
        dto.setCollector("collector-a");
        Monitor monitor = Monitor.builder().name("memory").instance("host").app("demoApp").id(1L).build();
        dto.setMonitor(monitor);
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        when(collectorDao.findCollectorByName("collector-a")).thenReturn(Optional.empty());

        IllegalArgumentException exception = assertThrows(IllegalArgumentException.class,
                () -> monitorService.validate(dto, null));

        assertEquals("The pinned collector does not exist.", exception.getMessage());
    }

    @Test
    void validateKeepsExistingPinnedCollector() {
        MonitorDto dto = new MonitorDto();
        dto.setParams(new ArrayList<>());
        dto.setCollector("collector-a");
        Monitor monitor = Monitor.builder().name("memory").instance("host").app("demoApp").id(1L).build();
        dto.setMonitor(monitor);
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        when(collectorDao.findCollectorByName("collector-a")).thenReturn(Optional.of(new Collector()));

        assertDoesNotThrow(() -> monitorService.validate(dto, null));
        assertEquals("collector-a", dto.getCollector());
    }

    /**
     * Parameter check - The required parameter is not filled
     */
    @Test
    void validateRequireMonitorParams() {
        MonitorDto dto = new MonitorDto();
        List<Param> params = new ArrayList<>();
        String field = "field";
        Param param = Param.builder()
                .field(field)
                .paramValue(null)
                .build();
        params.add(param);
        dto.setParams(params);
        Monitor monitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        dto.setMonitor(monitor);
        Boolean isModify = true;
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        Monitor existMonitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        when(monitorDao.findByWorkspaceIdAndName("owner", monitor.getName())).thenReturn(Optional.of(existMonitor));
        List<ParamDefineInfo> paramDefines = new ArrayList<>();
        ParamDefineInfo pd = newParamDefine(field, null, true);
        paramDefines.add(pd);
        when(appService.getAppParamDefines(monitor.getApp())).thenReturn(paramDefines);
        try {
            monitorService.validate(dto, isModify);
        } catch (IllegalArgumentException e) {
            assertEquals("Params field " + field + " is required.", e.getMessage());
        }
    }

    /**
     * Parameter check - Error for required parameter type
     */
    @Test
    void validateMonitorParamsType() {
        MonitorDto dto = new MonitorDto();
        List<Param> params = new ArrayList<>();
        String field = "field";
        Param param = Param.builder()
                .field(field)
                .paramValue("str")
                .build();
        params.add(param);
        dto.setParams(params);
        Monitor monitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        dto.setMonitor(monitor);
        Boolean isModify = true;
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        Monitor existMonitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        when(monitorDao.findByWorkspaceIdAndName("owner", monitor.getName())).thenReturn(Optional.of(existMonitor));
        List<ParamDefineInfo> paramDefines = new ArrayList<>();
        ParamDefineInfo paramDefine = newParamDefine(field, "number", true);
        paramDefine.setRange("[0,233]");
        paramDefines.add(paramDefine);
        when(appService.getAppParamDefines(monitor.getApp())).thenReturn(paramDefines);
        doThrow(new IllegalArgumentException("Params field " + field + " type "
                + paramDefine.getType() + " is invalid.")).when(paramValidatorManager).validate(any(), any());
        try {
            monitorService.validate(dto, isModify);
        } catch (IllegalArgumentException e) {
            assertEquals("Params field " + field + " type "
                    + paramDefine.getType() + " is invalid.", e.getMessage());
        }
    }

    /**
     * Parameter verification - This parameter is mandatory. - Integer parameter
     * range
     */
    @Test
    void validateMonitorParamsRange() {
        MonitorDto dto = new MonitorDto();
        List<Param> params = new ArrayList<>();
        String field = "field";
        Param param = Param.builder()
                .field(field)
                .paramValue("1150")
                .build();
        params.add(param);
        dto.setParams(params);
        Monitor monitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        dto.setMonitor(monitor);
        Boolean isModify = true;
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        Monitor existMonitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        when(monitorDao.findByWorkspaceIdAndName("owner", monitor.getName())).thenReturn(Optional.of(existMonitor));
        List<ParamDefineInfo> paramDefines = new ArrayList<>();
        ParamDefineInfo paramDefine = newParamDefine(field, "number", true);
        paramDefine.setRange("[0,233]");
        paramDefines.add(paramDefine);
        when(appService.getAppParamDefines(monitor.getApp())).thenReturn(paramDefines);
        doThrow(new IllegalArgumentException("Params field " + field + " type "
                + paramDefine.getType() + " over range " + paramDefine.getRange())).when(paramValidatorManager)
                .validate(any(), any());
        try {
            monitorService.validate(dto, isModify);
        } catch (IllegalArgumentException e) {
            assertEquals("Params field " + field + " type "
                    + paramDefine.getType() + " over range " + paramDefine.getRange(), e.getMessage());
        }
    }

    /**
     * Parameter check - Required - Length of the text parameter
     */
    @Test
    void validateMonitorParamsTextLimit() {
        MonitorDto dto = new MonitorDto();
        List<Param> params = new ArrayList<>();
        String field = "field";
        Param param = Param.builder()
                .field(field)
                .paramValue("1150")
                .build();
        params.add(param);
        dto.setParams(params);
        Monitor monitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        dto.setMonitor(monitor);
        Boolean isModify = true;
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        Monitor existMonitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        when(monitorDao.findByWorkspaceIdAndName("owner", monitor.getName())).thenReturn(Optional.of(existMonitor));
        List<ParamDefineInfo> paramDefines = new ArrayList<>();
        Short limit = 3;
        ParamDefineInfo paramDefine = newParamDefine(field, "text", true);
        paramDefine.setLimit(limit);
        paramDefines.add(paramDefine);
        when(appService.getAppParamDefines(monitor.getApp())).thenReturn(paramDefines);
        doThrow(new IllegalArgumentException("Params field " + field + " type "
                + paramDefine.getType() + " over limit " + limit)).when(paramValidatorManager).validate(any(), any());
        try {
            monitorService.validate(dto, isModify);
        } catch (IllegalArgumentException e) {
            assertEquals("Params field " + field + " type "
                    + paramDefine.getType() + " over limit " + limit, e.getMessage());
        }
    }

    /**
     * Parameter verification - Host IP address Parameter format
     */
    @ParameterizedTest
    @CsvSource({
            "Jane, true",
            "192.168.63.1, false"
    })
    void validateMonitorParamsHost(ArgumentsAccessor arguments) {
        String value = arguments.getString(0);
        Boolean checkException = arguments.getBoolean(1);

        MonitorDto dto = new MonitorDto();
        List<Param> params = new ArrayList<>();
        String field = "field";
        Param param = Param.builder()
                .field(field)
                .paramValue(value)
                .build();
        params.add(param);
        dto.setParams(params);
        Monitor monitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        dto.setMonitor(monitor);
        Boolean isModify = true;
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        Monitor existMonitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        when(monitorDao.findByWorkspaceIdAndName("owner", monitor.getName())).thenReturn(Optional.of(existMonitor));
        List<ParamDefineInfo> paramDefines = new ArrayList<>();
        Short limit = 3;
        ParamDefineInfo paramDefine = newParamDefine(field, "host", true);
        paramDefine.setLimit(limit);
        paramDefines.add(paramDefine);
        when(appService.getAppParamDefines(monitor.getApp())).thenReturn(paramDefines);
        if (checkException) {
            doThrow(new IllegalArgumentException(
                    "Params field " + field + " value " + value + " is invalid host value."))
                    .when(paramValidatorManager).validate(any(), any());
        }
        try {
            monitorService.validate(dto, isModify);
        } catch (IllegalArgumentException e) {
            if (checkException) {
                assertEquals("Params field " + field + " value " + value + " is invalid host value.", e.getMessage());
            }
        }
    }

    /**
     * Parameter check - Boolean type
     */
    @ParameterizedTest
    @CsvSource({
            "22, true",
            "true, false"
    })
    void validateMonitorParamsBoolean(ArgumentsAccessor arguments) {
        String value = arguments.getString(0);
        Boolean checkException = arguments.getBoolean(1);

        MonitorDto dto = new MonitorDto();
        List<Param> params = new ArrayList<>();
        String field = "field";
        Param param = Param.builder()
                .field(field)
                .paramValue(value)
                .build();
        params.add(param);
        dto.setParams(params);
        Monitor monitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        dto.setMonitor(monitor);
        Boolean isModify = true;
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        Monitor existMonitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        when(monitorDao.findByWorkspaceIdAndName("owner", monitor.getName())).thenReturn(Optional.of(existMonitor));
        List<ParamDefineInfo> paramDefines = new ArrayList<>();
        Short limit = 3;
        String type = "boolean";
        ParamDefineInfo paramDefine = newParamDefine(field, type, true);
        paramDefine.setLimit(limit);
        paramDefines.add(paramDefine);
        when(appService.getAppParamDefines(monitor.getApp())).thenReturn(paramDefines);
        if (checkException) {
            doThrow(new IllegalArgumentException("Params field " + field + " value "
                    + value + " is invalid boolean value.")).when(paramValidatorManager).validate(any(), any());
        }
        try {
            monitorService.validate(dto, isModify);
        } catch (IllegalArgumentException e) {
            if (checkException) {
                assertEquals("Params field " + field + " value "
                        + value + " is invalid boolean value.", e.getMessage());
            }
        }
    }

    /**
     * Parameter check - Boolean type
     */
    @ParameterizedTest
    @CsvSource({
            "wrongValue, true",
            "zh, false"
    })
    void validateMonitorParamsRadio(ArgumentsAccessor arguments) {
        String value = arguments.getString(0);
        Boolean checkException = arguments.getBoolean(1);

        MonitorDto dto = new MonitorDto();
        List<Param> params = new ArrayList<>();
        String field = "field";
        Param param = Param.builder()
                .field(field)
                .paramValue(value)
                .build();
        params.add(param);
        dto.setParams(params);
        Monitor monitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        dto.setMonitor(monitor);
        Boolean isModify = true;
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        Monitor existMonitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        when(monitorDao.findByWorkspaceIdAndName("owner", monitor.getName())).thenReturn(Optional.of(existMonitor));
        List<ParamDefineInfo> paramDefines = new ArrayList<>();
        Short limit = 3;
        String type = "radio";

        List<ParamDefineInfo.OptionInfo> options = new ArrayList<>();
        options.add(new ParamDefineInfo.OptionInfo("language", "zh"));
        ParamDefineInfo paramDefine = newParamDefine(field, type, true);
        paramDefine.setLimit(limit);
        paramDefine.setOptions(options);
        paramDefines.add(paramDefine);
        when(appService.getAppParamDefines(monitor.getApp())).thenReturn(paramDefines);
        if (checkException) {
            doThrow(new IllegalArgumentException("Params field " + field + " value "
                    + param.getParamValue() + " is invalid option value")).when(paramValidatorManager)
                    .validate(any(), any());
        }
        try {
            monitorService.validate(dto, isModify);
        } catch (IllegalArgumentException e) {
            if (checkException) {
                assertEquals("Params field " + field + " value "
                        + param.getParamValue() + " is invalid option value", e.getMessage());
            }
        }
    }

    /**
     * Parameter check - No defined type
     */
    @ParameterizedTest
    @CsvSource({
            "wrongValue, true",
            "zh, false"
    })
    void validateMonitorParamsNone(ArgumentsAccessor arguments) {
        String value = arguments.getString(0);
        Boolean checkException = arguments.getBoolean(1);

        MonitorDto dto = new MonitorDto();
        List<Param> params = new ArrayList<>();
        String field = "field";
        Param param = Param.builder()
                .field(field)
                .paramValue(value)
                .build();
        params.add(param);
        dto.setParams(params);
        Monitor monitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        dto.setMonitor(monitor);
        Boolean isModify = true;
        when(monitorDao.findByWorkspaceIdAndId("owner", monitor.getId())).thenReturn(Optional.of(monitor));
        Monitor existMonitor = Monitor.builder().name("memory").instance("host").id(1L).build();
        when(monitorDao.findByWorkspaceIdAndName("owner", monitor.getName())).thenReturn(Optional.of(existMonitor));
        List<ParamDefineInfo> paramDefines = new ArrayList<>();
        Short limit = 3;
        String type = "none";

        List<ParamDefineInfo.OptionInfo> options = new ArrayList<>();
        options.add(new ParamDefineInfo.OptionInfo("language", "zh"));
        ParamDefineInfo paramDefine = newParamDefine(field, type, true);
        paramDefine.setLimit(limit);
        paramDefine.setOptions(options);
        paramDefines.add(paramDefine);
        when(appService.getAppParamDefines(monitor.getApp())).thenReturn(paramDefines);
        if (checkException) {
            doThrow(new IllegalArgumentException("ParamDefine type " + paramDefine.getType() + " is invalid."))
                    .when(paramValidatorManager).validate(any(), any());
        }
        try {
            monitorService.validate(dto, isModify);
        } catch (IllegalArgumentException e) {
            if (checkException) {
                assertEquals("ParamDefine type " + paramDefine.getType() + " is invalid.", e.getMessage());
            }
        }
    }

    @ParameterizedTest
    @CsvSource({
            "push, 1, true",
            "push, 604800, true",
            "push, 604801, false",
            "linux, 1, false",
            "linux, 9, false",
            "linux, 10, true",
            "linux, 604800, true",
            "linux, 604801, false"
    })
    void validateIntervalScheduleBoundariesForNewAndModify(String app, int interval, boolean valid) {
        for (boolean isModify : List.of(false, true)) {
            MonitorDto dto = new MonitorDto();
            dto.setMonitor(Monitor.builder()
                    .id(isModify ? 1L : null)
                    .name("schedule-boundary")
                    .app(app)
                    .scheduleType("interval")
                    .cronExpression("0 0 * * * ?")
                    .intervals(interval)
                    .build());
            dto.setParams(Collections.emptyList());

            if (valid) {
                if (isModify) {
                    when(monitorDao.findByWorkspaceIdAndId("owner", 1L)).thenReturn(Optional.of(dto.getMonitor()));
                }
                assertDoesNotThrow(() -> monitorService.validate(dto, isModify));
                assertEquals("interval", dto.getMonitor().getScheduleType());
                assertEquals(null, dto.getMonitor().getCronExpression());
            } else {
                assertThrows(IllegalArgumentException.class, () -> monitorService.validate(dto, isModify));
            }
        }
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            0 0 * * * ? | true
            0 0 * * * | false
            invalid | false
            """)
    void validateCronScheduleUsesSpringSixFieldParserForNewAndModify(String expression, boolean valid) {
        for (boolean isModify : List.of(false, true)) {
            MonitorDto dto = new MonitorDto();
            dto.setMonitor(Monitor.builder()
                    .id(isModify ? 1L : null)
                    .name("cron-boundary")
                    .app("linux")
                    .scheduleType("cron")
                    .cronExpression(expression)
                    .build());
            dto.setParams(Collections.emptyList());

            if (valid) {
                if (isModify) {
                    when(monitorDao.findByWorkspaceIdAndId("owner", 1L)).thenReturn(Optional.of(dto.getMonitor()));
                }
                assertDoesNotThrow(() -> monitorService.validate(dto, isModify));
                assertEquals(10, dto.getMonitor().getIntervals());
            } else {
                assertThrows(IllegalArgumentException.class, () -> monitorService.validate(dto, isModify));
            }
        }
    }

    @Test
    void validateRejectsUnsupportedScheduleType() {
        MonitorDto dto = new MonitorDto();
        dto.setMonitor(Monitor.builder()
                .name("unsupported-schedule")
                .app("linux")
                .scheduleType("calendar")
                .intervals(10)
                .build());
        dto.setParams(Collections.emptyList());

        assertThrows(IllegalArgumentException.class, () -> monitorService.validate(dto, false));
    }

    @Test
    void modifyMonitor() {
        String value = "value";

        MonitorDto dto = new MonitorDto();
        List<Param> params = new ArrayList<>();
        String field = "host";
        Param param = Param.builder()
                .field(field)
                .paramValue(value)
                .build();
        params.add(param);
        dto.setParams(params);
        long monitorId = 1L;
        Monitor monitor = Monitor.builder().jobId(1L).intervals(10).app("app").name("memory").instance("host")
                .id(monitorId).build();
        dto.setMonitor(monitor);
        when(monitorDao.findByWorkspaceIdAndId("owner", monitorId)).thenReturn(Optional.empty());
        try {
            monitorService.modifyMonitor(dto.getMonitor(), dto.getParams(), null, null);
        } catch (IllegalArgumentException e) {
            assertEquals("Monitor not found", e.getMessage());
        }
        reset();
        /*
         * The [monitoring type] of monitor cannot be modified.
         */
        Monitor existErrorMonitor = Monitor.builder().app("app2").name("memory").instance("host").id(monitorId).build();
        when(monitorDao.findByWorkspaceIdAndId("owner", monitorId)).thenReturn(Optional.of(existErrorMonitor));
        try {
            monitorService.modifyMonitor(dto.getMonitor(), dto.getParams(), null, null);
        } catch (IllegalArgumentException e) {
            assertEquals("Can not modify monitor's app type", e.getMessage());
        }
        reset();
        Monitor existOkMonitor = Monitor.builder().jobId(1L).intervals(10).app("app").name("memory").instance("host")
                .id(monitorId).build();
        when(monitorDao.findByWorkspaceIdAndId("owner", monitorId)).thenReturn(Optional.of(existOkMonitor));
        when(monitorDao.save(any(Monitor.class))).thenThrow(RuntimeException.class);

        assertThrows(MonitorDatabaseException.class,
                () -> monitorService.modifyMonitor(dto.getMonitor(), dto.getParams(), null, null));
    }

    @Test
    void modifyMonitorDoesNotRunSynchronousDetectBeforeReturningSave() {
        long monitorId = 1L;
        Monitor monitor = Monitor.builder()
                .jobId(10L)
                .intervals(10)
                .app("mysql")
                .name("mysql-prod")
                .instance("127.0.0.1")
                .id(monitorId)
                .status(CommonConstants.MONITOR_DOWN_CODE)
                .build();
        List<Param> params = new ArrayList<>();
        params.add(Param.builder().field("host").paramValue("127.0.0.1").type((byte) 1).build());
        params.add(Param.builder().field("port").paramValue("3306").type((byte) 0).build());
        Monitor existOkMonitor = Monitor.builder()
                .jobId(10L)
                .intervals(10)
                .app("mysql")
                .name("mysql-prod")
                .instance("127.0.0.1:3306")
                .id(monitorId)
                .status(CommonConstants.MONITOR_DOWN_CODE)
                .build();
        Job job = new Job();
        Metrics availableMetric = new Metrics();
        availableMetric.setPriority((byte) 0);
        job.setMetrics(List.of(availableMetric));

        when(monitorDao.findByWorkspaceIdAndId("owner", monitorId)).thenReturn(Optional.of(existOkMonitor));
        when(appService.getAppDefine("mysql")).thenReturn(job);
        when(collectJobScheduling.updateAsyncCollectJob(any(Job.class))).thenReturn(11L);
        lenient().doThrow(new AssertionError("save must not block on one-time detect"))
                .when(collectJobScheduling).collectSyncJobData(any(Job.class));

        existOkMonitor.setWorkspaceId("owner");
        monitor.setWorkspaceId("untrusted");
        assertDoesNotThrow(() -> monitorService.modifyMonitor(monitor, params, null, null));
        assertEquals("owner", monitor.getWorkspaceId());
        assertEquals(10, job.getDefaultInterval());
        assertEquals("interval", job.getScheduleType());
        assertNull(job.getCronExpression());
        verify(monitorDao).save(any(Monitor.class));
        verify(paramDao).saveAll(params);
        verify(entityIdentityResolutionService).refreshAutoMonitorBinds(monitor);
    }

    @Test
    void modifyMonitorCanonicalizesStaticUriWithoutDuplicatingExplicitPort() {
        long monitorId = 2L;
        Monitor monitor = Monitor.builder()
                .id(monitorId)
                .jobId(20L)
                .intervals(10)
                .app("website")
                .name("site")
                .instance("client-controlled")
                .status(CommonConstants.MONITOR_UP_CODE)
                .build();
        Monitor existing = Monitor.builder()
                .id(monitorId)
                .jobId(20L)
                .intervals(10)
                .app("website")
                .name("site")
                .instance("old.example.com")
                .status(CommonConstants.MONITOR_UP_CODE)
                .build();
        List<Param> params = List.of(
                Param.builder().field("host").paramValue("https://example.com:8443/path").build(),
                Param.builder().field("port").paramValue("443").build());
        Job job = new Job();
        when(monitorDao.findByWorkspaceIdAndId("owner", monitorId)).thenReturn(Optional.of(existing));
        when(appService.getAppDefine("website")).thenReturn(job);
        when(collectJobScheduling.updateAsyncCollectJob(job)).thenReturn(21L);

        monitorService.modifyMonitor(monitor, params, null, null);

        assertEquals("https://example.com:8443/path", monitor.getInstance());
        assertEquals("https://example.com:8443/path",
                job.getMetadata().get(CommonConstants.LABEL_INSTANCE));
    }

    @Test
    void modifyMonitorNormalizesServiceDiscoveryRoundTripWithoutPortAppend() {
        long monitorId = 3L;
        Monitor monitor = Monitor.builder()
                .id(monitorId)
                .jobId(30L)
                .intervals(10)
                .app("mysql")
                .scrape("kubernetes")
                .name("discovery")
                .instance("unknow:3306")
                .status(CommonConstants.MONITOR_UP_CODE)
                .build();
        Monitor existing = Monitor.builder()
                .id(monitorId)
                .jobId(30L)
                .intervals(10)
                .app("mysql")
                .scrape("kubernetes")
                .name("discovery")
                .instance("unknow")
                .status(CommonConstants.MONITOR_UP_CODE)
                .build();
        List<Param> params = List.of(
                Param.builder().field("host").paramValue("db.example.com").build(),
                Param.builder().field("port").paramValue("3306").build());
        Job job = new Job();
        when(monitorDao.findByWorkspaceIdAndId("owner", monitorId)).thenReturn(Optional.of(existing));
        when(appService.getAppDefine("kubernetes")).thenReturn(job);
        when(collectJobScheduling.updateAsyncCollectJob(job)).thenReturn(31L);

        monitorService.modifyMonitor(monitor, params, null, null);

        assertEquals("unknow", monitor.getInstance());
        assertEquals("unknow", job.getMetadata().get(CommonConstants.LABEL_INSTANCE));
    }

    @Test
    void modifyMonitorServiceDiscoveryWithOmittedScrapeAndParams() {
        long monitorId = 100L;
        Monitor monitor = Monitor.builder()
                .id(monitorId)
                .intervals(10)
                .app("jvm")
                .name("jvm-discovery")
                .status(CommonConstants.MONITOR_UP_CODE)
                .build();
        Monitor existing = Monitor.builder()
                .id(monitorId)
                .jobId(55L)
                .intervals(10)
                .app("jvm")
                .scrape("nacos_sd")
                .name("jvm-discovery")
                .instance("unknow")
                .status(CommonConstants.MONITOR_UP_CODE)
                .build();
        List<Param> params = List.of(
                Param.builder().field("__nacos_sd_host__").paramValue("10.0.0.1").build(),
                Param.builder().field("__nacos_sd_port__").paramValue("8848").build()
        );
        Job job = new Job();
        when(monitorDao.findByWorkspaceIdAndId("owner", monitorId)).thenReturn(Optional.of(existing));
        when(appService.getAppDefine("nacos_sd")).thenReturn(job);
        when(collectJobScheduling.updateAsyncCollectJob(job)).thenReturn(56L);

        assertDoesNotThrow(() -> monitorService.modifyMonitor(monitor, params, null, null));

        assertEquals("nacos_sd", monitor.getScrape());
        assertEquals("unknow", monitor.getInstance());
        assertTrue(job.isSd());
        assertEquals(55L, job.getId());
        assertEquals(56L, monitor.getJobId());
        assertEquals("unknow", job.getMetadata().get(CommonConstants.LABEL_INSTANCE));
        assertEquals("jvm-discovery", job.getMetadata().get(CommonConstants.LABEL_INSTANCE_NAME));
    }

    @Test
    void modifyMonitorServiceDiscoveryPreservesJobIdWhenPaused() {
        long monitorId = 101L;
        Monitor monitor = Monitor.builder()
                .id(monitorId)
                .intervals(10)
                .app("jvm")
                .name("jvm-paused")
                .build();
        Monitor existing = Monitor.builder()
                .id(monitorId)
                .jobId(77L)
                .intervals(10)
                .app("jvm")
                .scrape("nacos_sd")
                .name("jvm-paused")
                .instance("unknow")
                .status(CommonConstants.MONITOR_PAUSED_CODE)
                .build();
        List<Param> params = List.of();
        when(monitorDao.findByWorkspaceIdAndId("owner", monitorId)).thenReturn(Optional.of(existing));

        assertDoesNotThrow(() -> monitorService.modifyMonitor(monitor, params, null, null));

        assertEquals("nacos_sd", monitor.getScrape());
        assertEquals(77L, monitor.getJobId());
        assertEquals(CommonConstants.MONITOR_PAUSED_CODE, monitor.getStatus());
        verify(monitorDao).save(monitor);
    }

    @Test
    void validateModifyServiceDiscoveryWithoutHostPort() {
        long monitorId = 102L;
        MonitorDto dto = new MonitorDto();
        dto.setMonitor(Monitor.builder()
                .id(monitorId)
                .name("sd-monitor")
                .app("jvm")
                .intervals(10)
                .build());
        dto.setParams(List.of(
                Param.builder().field("__nacos_sd_host__").paramValue("127.0.0.1").build()
        ));
        Monitor existing = Monitor.builder()
                .id(monitorId)
                .name("sd-monitor")
                .app("jvm")
                .scrape("nacos_sd")
                .build();
        when(monitorDao.findByWorkspaceIdAndId("owner", monitorId)).thenReturn(Optional.of(existing));
        when(appService.getAppParamDefines("jvm")).thenReturn(List.of(
                newParamDefine("host", "host", true),
                newParamDefine("port", "number", true)
        ));
        when(appService.getAppParamDefines("nacos_sd")).thenReturn(List.of(
                newParamDefine("__nacos_sd_host__", "text", true)
        ));

        assertDoesNotThrow(() -> monitorService.validate(dto, true));
        assertEquals("nacos_sd", dto.getMonitor().getScrape());
    }

    @Test
    void deleteMonitor() {
        Set<Long> ids = new HashSet<>();
        ids.add(1L);
        List<Monitor> monitors = new ArrayList<>();
        for (Long id : ids) {
            Monitor monitor = Monitor.builder().jobId(id).intervals(10).app("app").name("memory").instance("host").id(id)
                    .build();
            monitors.add(monitor);
        }
        when(monitorDao.countByWorkspaceIdAndIdIn("owner", ids)).thenReturn((long) ids.size());
        when(monitorDao.findByWorkspaceIdAndIdIn("owner", ids)).thenReturn(monitors);

        assertDoesNotThrow(() -> monitorService.deleteMonitor(1L));
    }

    @Test
    void deleteMonitors() {
        Set<Long> ids = new HashSet<>();
        ids.add(1L);
        ids.add(2L);

        List<Monitor> monitors = new ArrayList<>();
        for (Long id : ids) {
            Monitor monitor = Monitor.builder().jobId(id).intervals(10).app("app").name("memory").instance("host").id(id)
                    .build();
            monitors.add(monitor);
        }
        when(monitorDao.countByWorkspaceIdAndIdIn("owner", ids)).thenReturn((long) ids.size());
        when(monitorDao.findByWorkspaceIdAndIdIn("owner", ids)).thenReturn(monitors);
        assertDoesNotThrow(() -> monitorService.deleteMonitors(ids));
        verify(entityMonitorBindService).deleteMonitorBindsByMonitorIds(ids);
    }

    @Test
    void deleteMonitorsDeleteParamsForExpandedSubMonitorIds() {
        Set<Long> ids = new HashSet<>();
        ids.add(1L);
        ids.add(2L);
        Set<Long> expandedIds = Set.of(1L, 2L, 3L);
        when(monitorBindDao.findMonitorBindsByBizIdIn(ids)).thenReturn(List.of(MonitorBind.builder()
                .bizId(1L)
                .monitorId(3L)
                .build()));
        when(monitorDao.countByWorkspaceIdAndIdIn("owner", ids)).thenReturn((long) ids.size());
        when(monitorDao.findByWorkspaceIdAndIdIn("owner", expandedIds)).thenReturn(List.of(
                Monitor.builder().jobId(1L).intervals(10).app("app").name("memory").instance("host").id(1L).build(),
                Monitor.builder().jobId(2L).intervals(10).app("app").name("disk").instance("host").id(2L).build(),
                Monitor.builder().jobId(3L).intervals(10).app("app").name("child").instance("host").id(3L).build()));

        assertDoesNotThrow(() -> monitorService.deleteMonitors(ids));

        verify(paramDao).deleteParamsByMonitorIdIn(expandedIds);
        verify(entityMonitorBindService).deleteMonitorBindsByMonitorIds(expandedIds);
    }

    @Test
    void deleteMonitorsIgnoresNullServiceDiscoveryChildMonitorIds() {
        Set<Long> ids = new HashSet<>();
        ids.add(1L);
        ids.add(2L);
        Set<Long> expandedIds = Set.of(1L, 2L, 3L);
        when(monitorBindDao.findMonitorBindsByBizIdIn(ids)).thenReturn(List.of(
                MonitorBind.builder()
                        .bizId(1L)
                        .monitorId(null)
                        .build(),
                MonitorBind.builder()
                        .bizId(2L)
                        .monitorId(3L)
                        .build()));
        when(monitorDao.countByWorkspaceIdAndIdIn("owner", ids)).thenReturn((long) ids.size());
        when(monitorDao.findByWorkspaceIdAndIdIn("owner", expandedIds)).thenReturn(List.of(
                Monitor.builder().jobId(1L).intervals(10).app("app").name("memory").instance("host").id(1L).build(),
                Monitor.builder().jobId(2L).intervals(10).app("app").name("disk").instance("host").id(2L).build(),
                Monitor.builder().jobId(3L).intervals(10).app("app").name("child").instance("host").id(3L).build()));

        assertDoesNotThrow(() -> monitorService.deleteMonitors(ids));

        verify(monitorDao).findByWorkspaceIdAndIdIn("owner", expandedIds);
        verify(paramDao).deleteParamsByMonitorIdIn(expandedIds);
        verify(entityMonitorBindService).deleteMonitorBindsByMonitorIds(expandedIds);
    }

    @Test
    void deleteMonitorsIgnoresNullSubmittedMonitorIds() {
        Set<Long> submittedIds = new HashSet<>();
        submittedIds.add(null);
        submittedIds.add(1L);
        Set<Long> sanitizedIds = Set.of(1L);
        Set<Long> expandedIds = Set.of(1L, 3L);
        when(monitorBindDao.findMonitorBindsByBizIdIn(sanitizedIds)).thenReturn(List.of(MonitorBind.builder()
                .bizId(1L)
                .monitorId(3L)
                .build()));
        when(monitorDao.countByWorkspaceIdAndIdIn("owner", sanitizedIds)).thenReturn((long) sanitizedIds.size());
        when(monitorDao.findByWorkspaceIdAndIdIn("owner", expandedIds)).thenReturn(List.of(
                Monitor.builder().jobId(1L).intervals(10).app("app").name("memory").instance("host").id(1L).build(),
                Monitor.builder().jobId(3L).intervals(10).app("app").name("child").instance("host").id(3L).build()));

        assertDoesNotThrow(() -> monitorService.deleteMonitors(submittedIds));

        verify(monitorBindDao).findMonitorBindsByBizIdIn(sanitizedIds);
        verify(monitorDao).findByWorkspaceIdAndIdIn("owner", expandedIds);
        verify(paramDao).deleteParamsByMonitorIdIn(expandedIds);
        verify(entityMonitorBindService).deleteMonitorBindsByMonitorIds(expandedIds);
    }

    @Test
    void getMonitorDto() {
        long id = 1L;
        Monitor monitor = Monitor.builder().jobId(id).intervals(10).app("app").name("memory").instance("host").id(id)
                .build();
        when(monitorDao.findByWorkspaceIdAndId("owner", id)).thenReturn(Optional.of(monitor));
        List<Param> params = Collections.singletonList(new Param());
        when(paramDao.findParamsByMonitorId(id)).thenReturn(params);
        Job job = new Job();
        job.setMetrics(new ArrayList<>());
        when(appService.getAppDefine(monitor.getApp())).thenReturn(job);
        when(collectorMonitorBindDao.findCollectorMonitorBindByMonitorId(monitor.getId())).thenReturn(Optional.empty());
        MonitorDto monitorDto = monitorService.getMonitorDto(id);
        assertNotNull(monitorDto);
    }

    @Test
    void getMonitorDtoMasksCredentialsButExportKeepsCiphertext() {
        long id = 2L;
        Monitor monitor = Monitor.builder()
                .jobId(id)
                .intervals(60)
                .app("ollama")
                .name("ollama-export")
                .instance("localhost")
                .id(id)
                .build();
        String ciphertext = AesUtil.aesEncode("portable-secret");
        Param secret = Param.builder()
                .monitorId(id)
                .field("apiKey")
                .paramValue(ciphertext)
                .type(CommonConstants.PARAM_TYPE_PASSWORD)
                .build();
        when(monitorDao.findByWorkspaceIdAndId("owner", id)).thenReturn(Optional.of(monitor));
        when(paramDao.findParamsByMonitorId(id)).thenReturn(List.of(secret));
        Job job = new Job();
        job.setMetrics(new ArrayList<>());
        when(appService.getAppDefine(monitor.getApp())).thenReturn(job);
        when(collectorMonitorBindDao.findCollectorMonitorBindByMonitorId(id)).thenReturn(Optional.empty());

        MonitorDto response = monitorService.getMonitorDto(id);
        MonitorDto export = monitorService.getMonitorDtoForExport(id);

        assertEquals(MonitorParam.SECRET_MASK, response.getParamInfos().getFirst().getParamValue());
        assertEquals(ciphertext, export.getParamInfos().getFirst().getParamValue());
    }

    @Test
    void getMonitors() {
        when(monitorDao.findAll(any(Specification.class), any(PageRequest.class))).thenAnswer((invocation) -> {
            Specification<Monitor> spec = invocation.getArgument(0);
            CriteriaBuilder cb = mock(CriteriaBuilder.class);
            CriteriaQuery<?> query = mock(CriteriaQuery.class);
            Root<Monitor> root = mock(Root.class);
            spec.toPredicate(root, query, cb);
            return Page.empty();
        });
        assertNotNull(monitorService.getMonitors(null, null, "9.111", null, "gmtCreate", "desc", 1, 1, null));
        assertNotNull(monitorService.getMonitors(null, null, "9", null, "gmtCreate", "desc", 1, 1, null));
    }

    @Test
    @SuppressWarnings("unchecked")
    void getMonitorsTreatsEqualsLabelFilterAsKeyValuePair() {
        when(monitorDao.findAll(any(Specification.class), any(PageRequest.class))).thenAnswer((invocation) -> {
            Specification<Monitor> spec = invocation.getArgument(0);
            CriteriaBuilder cb = mock(CriteriaBuilder.class);
            CriteriaQuery<?> query = mock(CriteriaQuery.class);
            Root<Monitor> root = mock(Root.class);
            Path<String> workspacePath = mock(Path.class);
            when(root.<String>get("workspaceId")).thenReturn(workspacePath);
            Path<String> labelsPath = mock(Path.class);
            when(root.<String>get("labels")).thenReturn(labelsPath);

            spec.toPredicate(root, query, cb);

            verify(cb).equal(workspacePath, "owner");
            verify(cb).like(labelsPath, "%\"team\":\"platform\"%");
            return Page.empty();
        });

        assertNotNull(monitorService.getMonitors(
                null, null, null, null, "gmtCreate", "desc", 1, 1, "team=platform"));
    }

    @Test
    void cancelManageMonitors() {
        HashSet<Long> ids = new HashSet<>();
        ids.add(1L);
        ids.add(2L);

        List<Monitor> monitors = new ArrayList<>();
        for (Long id : ids) {
            Monitor monitor = Monitor.builder().jobId(id).intervals(10).app("app").name("memory").instance("host").id(id)
                    .build();
            monitors.add(monitor);
        }
        when(monitorDao.countByWorkspaceIdAndIdIn("owner", ids)).thenReturn((long) ids.size());
        when(monitorDao.findByWorkspaceIdAndIdIn("owner", ids)).thenReturn(monitors);
        assertDoesNotThrow(() -> monitorService.cancelManageMonitors(ids));
    }

    @Test
    void cancelManageMonitorsExpandsSubMonitorsWithoutMutatingSubmittedIds() {
        Set<Long> submittedIds = Set.of(1L, 2L);
        Set<Long> expandedIds = Set.of(1L, 2L, 3L);
        when(monitorBindDao.findMonitorBindsByBizIdIn(submittedIds)).thenReturn(List.of(MonitorBind.builder()
                .bizId(1L)
                .monitorId(3L)
                .build()));
        when(monitorDao.countByWorkspaceIdAndIdIn("owner", submittedIds)).thenReturn((long) submittedIds.size());
        when(monitorDao.findByWorkspaceIdAndIdIn("owner", expandedIds)).thenReturn(List.of(
                Monitor.builder().jobId(1L).status(CommonConstants.MONITOR_PAUSED_CODE).id(1L).build(),
                Monitor.builder().jobId(2L).status(CommonConstants.MONITOR_PAUSED_CODE).id(2L).build(),
                Monitor.builder().jobId(3L).status(CommonConstants.MONITOR_PAUSED_CODE).id(3L).build()));

        assertDoesNotThrow(() -> monitorService.cancelManageMonitors(submittedIds));

        assertEquals(Set.of(1L, 2L), submittedIds);
        verify(monitorDao).findByWorkspaceIdAndIdIn("owner", expandedIds);
    }

    @Test
    void enableManageMonitors() {
        HashSet<Long> ids = new HashSet<>();
        ids.add(1L);
        ids.add(2L);

        List<Monitor> monitors = new ArrayList<>();
        for (Long id : ids) {
            Monitor monitor = Monitor.builder().jobId(id).intervals(10)
                    .scheduleType("cron").cronExpression("0 0 * * * ?")
                    .app("app").name("memory").instance("host").id(id)
                    .build();
            monitor.setStatus(CommonConstants.MONITOR_PAUSED_CODE);
            monitors.add(monitor);
        }
        when(monitorDao.countByWorkspaceIdAndIdIn("owner", ids)).thenReturn((long) ids.size());
        when(monitorDao.findByWorkspaceIdAndIdIn("owner", ids)).thenReturn(monitors);
        Job job = new Job();
        job.setMetrics(new ArrayList<>());
        job.setParams(new ArrayList<>());
        when(appService.getAppDefine(monitors.get(0).getApp())).thenReturn(job);
        List<Param> params = Collections.singletonList(new Param());
        when(paramDao.findParamsByMonitorId(monitors.get(0).getId())).thenReturn(params);
        assertDoesNotThrow(() -> monitorService.enableManageMonitors(ids));
        assertEquals(10, job.getDefaultInterval());
        assertEquals("cron", job.getScheduleType());
        assertEquals("0 0 * * * ?", job.getCronExpression());
        monitors.forEach(monitor -> assertEquals(CommonConstants.MONITOR_PENDING_CODE, monitor.getStatus()));
    }

    @Test
    void enableManageMonitorsExpandsSubMonitorsWithoutMutatingSubmittedIds() {
        Set<Long> submittedIds = Set.of(1L, 2L);
        Set<Long> expandedIds = Set.of(1L, 2L, 3L);
        when(monitorBindDao.findMonitorBindsByBizIdIn(submittedIds)).thenReturn(List.of(MonitorBind.builder()
                .bizId(1L)
                .monitorId(3L)
                .build()));
        when(monitorDao.countByWorkspaceIdAndIdIn("owner", submittedIds)).thenReturn((long) submittedIds.size());
        when(monitorDao.findByWorkspaceIdAndIdIn("owner", expandedIds)).thenReturn(List.of(
                Monitor.builder().jobId(1L).status(CommonConstants.MONITOR_UP_CODE).id(1L).build(),
                Monitor.builder().jobId(2L).status(CommonConstants.MONITOR_UP_CODE).id(2L).build(),
                Monitor.builder().jobId(3L).status(CommonConstants.MONITOR_UP_CODE).id(3L).build()));

        assertDoesNotThrow(() -> monitorService.enableManageMonitors(submittedIds));

        assertEquals(Set.of(1L, 2L), submittedIds);
        verify(monitorDao).findByWorkspaceIdAndIdIn("owner", expandedIds);
    }

    @Test
    void getAllAppMonitorsCount() {

        List<AppCount> appCounts = new ArrayList<>();
        AppCount appCount = new AppCount();
        appCount.setApp("test");
        appCount.setStatus(CommonConstants.MONITOR_UP_CODE);
        appCounts.add(appCount);
        when(monitorDao.findAppsStatusCount("owner")).thenReturn(appCounts);

        Job job = new Job();
        job.setMetrics(new ArrayList<>());
        when(appService.getAppDefine(appCounts.get(0).getApp())).thenReturn(job);

        assertDoesNotThrow(() -> monitorService.getAllAppMonitorsCount());
    }

    @Test
    void getAllAppMonitorsCountIncludesPendingMonitorsInTotal() {
        AppCount pending = new AppCount("test", CommonConstants.MONITOR_PENDING_CODE, 2L);
        when(monitorDao.findAppsStatusCount("owner")).thenReturn(List.of(pending));
        Job job = new Job();
        job.setMetrics(new ArrayList<>());
        when(appService.getAppDefine("test")).thenReturn(job);

        List<AppCount> result = monitorService.getAllAppMonitorsCount();

        assertEquals(1, result.size());
        assertEquals(2L, result.getFirst().getSize());
        assertEquals(0L, result.getFirst().getAvailableSize());
        assertEquals(0L, result.getFirst().getUnAvailableSize());
        assertEquals(0L, result.getFirst().getUnManageSize());
    }

    @Test
    void getMonitor() {
        long monitorId = 1L;
        when(monitorDao.findByWorkspaceIdAndId("owner", monitorId)).thenReturn(Optional.empty());
        assertDoesNotThrow(() -> monitorService.getMonitor(monitorId));
    }

    @Test
    void updateMonitorStatus() {
        when(monitorDao.updateMonitorStatus("owner", 1L, CommonConstants.MONITOR_UP_CODE)).thenReturn(1);
        assertDoesNotThrow(() -> monitorService.updateMonitorStatus(1L, CommonConstants.MONITOR_UP_CODE));
    }

    @Test
    void getAppMonitors() {
        when(monitorDao.findByWorkspaceIdAndApp("owner", "test")).thenReturn(List.of());

        assertDoesNotThrow(() -> monitorService.getAppMonitors("test"));
    }

    @Test
    void getMonitorMetrics() {
        Assertions.assertDoesNotThrow(() -> appService.getAppDefineMetricNames("test"));
    }

    @Test
    void copyMonitors() {
        Monitor monitor = Monitor.builder()
                .intervals(10)
                .name("memory")
                .app("demoApp")
                .instance("localhost")
                .build();
        Job job = new Job();
        when(appService.getAppDefine(monitor.getApp())).thenReturn(job);
        List<Param> params = Collections.singletonList(
                Param.builder().field("host").paramValue("localhost").build());
        when(monitorDao.findByWorkspaceIdAndId("owner", 1L)).thenReturn(Optional.of(monitor));
        when(paramDao.findParamsByMonitorId(1L)).thenReturn(params);
        assertDoesNotThrow(() -> monitorService.copyMonitor(1L));
    }

    @Test
    void copyMonitorMissingSourceUsesNamedDomainException() {
        when(monitorDao.findByWorkspaceIdAndId("owner", 1L)).thenReturn(Optional.empty());

        assertThrows(MonitorCopySourceNotFoundException.class, () -> monitorService.copyMonitor(1L));
    }

    @Test
    void copyMonitorUsesNextAvailableCopyName() {
        Monitor monitor = Monitor.builder()
                .intervals(10)
                .name("memory")
                .app("demoApp")
                .instance("localhost")
                .build();
        Job job = new Job();
        when(appService.getAppDefine(monitor.getApp())).thenReturn(job);
        when(monitorDao.findByWorkspaceIdAndId("owner", 1L)).thenReturn(Optional.of(monitor));
        when(paramDao.findParamsByMonitorId(1L)).thenReturn(Collections.singletonList(
                Param.builder().field("host").paramValue("localhost").build()));
        when(monitorDao.findByWorkspaceIdAndName("owner", "memory_copy"))
                .thenReturn(Optional.of(Monitor.builder().id(2L).name("memory_copy").build()));
        when(monitorDao.findByWorkspaceIdAndName("owner", "memory_copy_2"))
                .thenReturn(Optional.of(Monitor.builder().id(3L).name("memory_copy_2").build()));
        when(monitorDao.findByWorkspaceIdAndName("owner", "memory_copy_3")).thenReturn(Optional.empty());

        assertDoesNotThrow(() -> monitorService.copyMonitor(1L));

        verify(monitorDao).save(argThat(saved -> "memory_copy_3".equals(saved.getName())));
    }

    @Test
    void exportAll() throws Exception {
        when(monitorDao.findIdsByWorkspaceId("owner")).thenReturn(List.of(1L, 2L));

        // Create a mock HttpServletResponse
        jakarta.servlet.http.HttpServletResponse mockResponse = org.mockito.Mockito
                .mock(jakarta.servlet.http.HttpServletResponse.class);

        // Test the exportAll method
        assertDoesNotThrow(() -> monitorService.exportAll("JSON", mockResponse));
        verify(monitorImExportHelper).export(List.of(1L, 2L), "JSON", mockResponse);
    }

    @Test
    void jexlKeyword() {

        List<Metrics.Field> fields = new ArrayList<>();
        fields.add(Metrics.Field.builder().field("size").build());

        List<Metrics> metrics = new ArrayList<>();
        metrics.add(Metrics.builder().name("metricsName").fields(fields).build());

        Job job = new Job();
        job.setApp("testJob");
        job.setMetrics(metrics);
        Monitor monitor = Monitor.builder().jobId(1L).intervals(10).app(job.getApp()).name(job.getApp()).instance("host")
                .build();

        List<Param> params = new ArrayList<>();
        params.add(Param.builder().field("field").paramValue("value").build());

        MonitorDto dto = new MonitorDto();
        dto.setMonitor(monitor);
        dto.setParams(params);

        when(appService.getAppDefine(monitor.getApp())).thenReturn(job);
        IllegalArgumentException exception = assertThrows(IllegalArgumentException.class,
                () -> monitorService.validate(dto, null));
        assertEquals("testJob metricsName size prohibited keywords, please modify the template information.",
                exception.getMessage());
    }
}
