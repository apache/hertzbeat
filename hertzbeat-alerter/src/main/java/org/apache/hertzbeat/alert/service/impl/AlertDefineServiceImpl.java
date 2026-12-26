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

package org.apache.hertzbeat.alert.service.impl;

import jakarta.annotation.Resource;
import tools.jackson.core.type.TypeReference;
import jakarta.persistence.criteria.CriteriaBuilder;
import jakarta.persistence.criteria.Predicate;
import jakarta.servlet.http.HttpServletResponse;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.jexl3.JexlExpression;
import org.apache.hertzbeat.alert.calculate.periodic.PeriodicAlertRuleScheduler;
import org.apache.hertzbeat.alert.dao.AlertDefineDao;
import org.apache.hertzbeat.alert.service.AlertDefineImExportService;
import org.apache.hertzbeat.alert.service.AlertDefineService;
import org.apache.hertzbeat.alert.service.DataSourceService;
import org.apache.hertzbeat.alert.service.MetricAlertSource;
import org.apache.hertzbeat.alert.service.MetricWindowReader;
import org.apache.hertzbeat.alert.service.LogWindowReader;
import org.apache.hertzbeat.common.observability.gateway.TelemetrySourceContext;
import org.apache.hertzbeat.base.dao.LabelDao;
import org.apache.hertzbeat.base.service.LabelService;
import org.apache.hertzbeat.common.cache.CacheFactory;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.constants.ExportFileConstants;
import org.apache.hertzbeat.common.constants.SignConstants;
import org.apache.hertzbeat.common.entity.alerter.AlertDefine;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.entity.manager.Label;
import org.apache.hertzbeat.common.support.exception.AlertExpressionException;
import org.apache.hertzbeat.common.util.FileUtil;
import org.apache.hertzbeat.common.util.JexlExpressionRunner;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.warehouse.store.history.tsdb.HistoryDataReader;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.util.StringUtils;
import org.springframework.web.multipart.MultipartFile;

import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Alarm definition management interface implementation
 */
@Service
@Transactional(rollbackFor = Exception.class)
@Slf4j
public class AlertDefineServiceImpl implements AlertDefineService {

    @Autowired
    private AlertDefineDao alertDefineDao;

    @Autowired
    private PeriodicAlertRuleScheduler periodicAlertRuleScheduler;

    @Resource
    private LabelService labelService;

    @Resource
    private LabelDao labelDao;

    @Autowired(required = false)
    private List<HistoryDataReader> historyDataReaders = Collections.emptyList();

    private final DataSourceService dataSourceService;

    @Autowired(required = false)
    private LogWindowReader logWindows;

    private final Map<String, AlertDefineImExportService> alertDefineImExportServiceMap = new HashMap<>();

    private static final String CONTENT_TYPE = MediaType.APPLICATION_OCTET_STREAM_VALUE + SignConstants.SINGLE_MARK + "charset=" + StandardCharsets.UTF_8;
    private static final long REALTIME_LOG_PREVIEW_WINDOW_MS = 15 * 60 * 1000L;
    private static final int REALTIME_LOG_PREVIEW_CANDIDATE_LIMIT = 50;
    private static final int REALTIME_LOG_PREVIEW_MATCH_LIMIT = 3;

    private static final Set<String> SYSTEM_BUILT_IN_LABELS = Set.of(
            CommonConstants.LABEL_INSTANCE,
            CommonConstants.LABEL_DEFINE_ID,
            CommonConstants.LABEL_ALERT_NAME,
            CommonConstants.LABEL_INSTANCE_NAME,
            CommonConstants.LABEL_ALERT_SEVERITY,
            CommonConstants.ALERT_MODE_LABEL
    );

    public AlertDefineServiceImpl(List<AlertDefineImExportService> alertDefineImExportServiceList, DataSourceService dataSourceService) {
        alertDefineImExportServiceList.forEach(it -> alertDefineImExportServiceMap.put(it.type(), it));
        this.dataSourceService = dataSourceService;
    }

    @Override
    public void validate(AlertDefine alertDefine, boolean isModify) throws IllegalArgumentException {
        MetricAlertSource.validateWrite(alertDefine);
        if (LogWindowReader.DATASOURCE.equals(alertDefine.getDatasource())) {
            if (!CommonConstants.LOG_ALERT_THRESHOLD_TYPE_PERIODIC.equals(alertDefine.getType()) || alertDefine.getPeriod() == null
                    || alertDefine.getPeriod() <= 0 || alertDefine.getTimes() != null && alertDefine.getTimes() <= 0) {
                throw new IllegalArgumentException("A log monitor requires a periodic log rule and a positive evaluation period.");
            }
            requireLogWindowReader().validate(AuthTokenRequestContext.currentAuthenticatedWorkspaceId(), alertDefine.getExpr());
        }
        if (CommonConstants.METRIC_ALERT_THRESHOLD_TYPE_PERIODIC.equals(alertDefine.getType())) {
            try {
                dataSourceService.validateMetricExpression(alertDefine.getDatasource(), alertDefine.getExpr(),
                        DataSourceService.metricProvider(alertDefine));
            } catch (AlertExpressionException e) {
                throw new IllegalArgumentException(e.getMessage(), e);
            }
        }
        if (CommonConstants.LOG_ALERT_THRESHOLD_TYPE_REALTIME.equals(alertDefine.getType())
                && alertDefine.getPeriod() != null && alertDefine.getPeriod() <= 0) {
            throw new IllegalArgumentException("alert period must be positive");
        }
        if (StringUtils.hasText(alertDefine.getExpr())) {
            if (CommonConstants.METRIC_ALERT_THRESHOLD_TYPE_REALTIME.equals(alertDefine.getType())
                    || CommonConstants.LOG_ALERT_THRESHOLD_TYPE_REALTIME.equals(alertDefine.getType())) {
                try {
                    JexlExpressionRunner.compile(alertDefine.getExpr());
                } catch (Exception e) {
                    throw new IllegalArgumentException("alert expr error: " + e.getMessage());
                }
            }
        }
        // the name of the alarm rule is unique
        Optional<AlertDefine> optional = alertDefineDao.findAlertDefineByName(alertDefine.getName());
        if (optional.isPresent()) {
            if (!isModify || !optional.get().getId().equals(alertDefine.getId())) {
                throw new IllegalArgumentException("alert name already exists");
            }
        }
    }

    @Override
    public void addAlertDefine(AlertDefine alertDefine) throws RuntimeException {
        if (alertDefine.getId() != null) {
            throw new IllegalArgumentException("New alert definitions must omit the ID");
        }
        saveNewCustomLabel(alertDefine);
        alertDefine = alertDefineDao.saveAndFlush(alertDefine);
        final AlertDefine savedRule = alertDefine;
        runAfterCommitOrImmediate(() -> {
            periodicAlertRuleScheduler.updateSchedule(savedRule);
            CacheFactory.clearAlertDefineCache();
        });
    }

    @Override
    public void modifyAlertDefine(AlertDefine alertDefine) throws RuntimeException {
        AlertDefine stored = alertDefine.getId() == null ? null : getAlertDefine(alertDefine.getId());
        if (stored == null) {
            throw new IllegalArgumentException("Alert definition not found");
        }
        if (MetricAlertSource.isSelf(alertDefine) != MetricAlertSource.isSelf(stored)) {
            throw new IllegalArgumentException("The telemetry source of an existing alert definition cannot change.");
        }
        if (!StringUtils.hasText(stored.getWorkspaceId()) && (MetricAlertSource.isSelf(alertDefine)
                || MetricWindowReader.DATASOURCE.equals(alertDefine.getDatasource()))) {
            throw new IllegalArgumentException("This metric rule requires a recorded workspace owner. Create a new rule in this workspace.");
        }
        if (LogWindowReader.DATASOURCE.equals(stored.getDatasource()) && !LogWindowReader.DATASOURCE.equals(alertDefine.getDatasource())
                || LogWindowReader.DATASOURCE.equals(alertDefine.getDatasource()) && !StringUtils.hasText(stored.getWorkspaceId())) {
            throw new IllegalArgumentException("A log monitor requires its original datasource and recorded workspace.");
        }
        alertDefine.setWorkspaceId(stored.getWorkspaceId());
        alertDefine.setCreator(stored.getCreator());
        alertDefine.setGmtCreate(stored.getGmtCreate());
        saveNewCustomLabel(alertDefine);
        alertDefineDao.saveAndFlush(alertDefine);
        final AlertDefine modifiedRule = alertDefine;
        runAfterCommitOrImmediate(() -> {
            periodicAlertRuleScheduler.updateSchedule(modifiedRule);
            CacheFactory.clearAlertDefineCache();
        });
    }

    @Override
    public void disableAlertDefine(long id) {
        AlertDefine stored = getAlertDefine(id);
        if (stored == null) {
            throw new IllegalArgumentException("Alert definition not found");
        }
        stored.setEnable(false);
        alertDefineDao.saveAndFlush(stored);
        runAfterCommitOrImmediate(() -> {
            periodicAlertRuleScheduler.cancelSchedule(id);
            CacheFactory.clearAlertDefineCache();
        });
    }

    private void saveNewCustomLabel(AlertDefine alertDefine) {
        Map<String, String> labels = alertDefine.getLabels();
        if (labels == null) {
            labels = new HashMap<>(8);
            alertDefine.setLabels(labels);
        }
        Map<String, String> customLabels = labels.entrySet().stream()
            .filter(entry -> !isSystemBuiltInLabel(entry.getKey()))
            .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
        List<Label> addLabels = labelService.determineNewLabels(customLabels.entrySet());
        if (!addLabels.isEmpty()) {
            labelDao.saveAll(addLabels);
        }
    }

    private boolean isSystemBuiltInLabel(String labelKey) {
        return SYSTEM_BUILT_IN_LABELS.contains(labelKey);
    }

    @Override
    public void deleteAlertDefine(long alertId) throws RuntimeException {
        deleteAlertDefines(Set.of(alertId));
    }

    @Override
    public AlertDefine getAlertDefine(long alertId) throws RuntimeException {
        return alertDefineDao.findOne(visibleDefinitions().and((root, query, cb) -> cb.equal(root.get("id"), alertId)))
                .orElse(null);
    }

    @Override
    public void deleteAlertDefines(Set<Long> alertIds) throws RuntimeException {
        var visible = visibleDefinitions().and((root, query, cb) -> root.get("id").in(alertIds));
        Set<Long> ids = alertDefineDao.findBy(visible, rows -> rows.as(RuleId.class).all()
                .stream().map(RuleId::getId).collect(Collectors.toSet()));
        if (ids.isEmpty()) {
            return;
        }
        alertDefineDao.deleteAlertDefinesByIdIn(ids);
        runAfterCommitOrImmediate(() -> {
            for (Long alertId : ids) {
                periodicAlertRuleScheduler.cancelSchedule(alertId);
            }
            CacheFactory.clearAlertDefineCache();
        });
    }

    private void runAfterCommitOrImmediate(Runnable action) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            action.run();
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                action.run();
            }
        });
    }

    /** Identifier projection for visible batch mutations. */
    interface RuleId {
        Long getId();
    }

    private static Specification<AlertDefine> visibleDefinitions() {
        String workspace = AuthTokenRequestContext.currentAuthenticatedWorkspaceId();
        return (root, query, cb) -> {
            var owner = root.<String>get("workspaceId");
            if (workspace == null) {
                return cb.isNull(owner);
            }
            var owned = cb.equal(owner, workspace);
            // The installation's default workspace retains management of pre-ownership definitions.
            return AuthTokenScopes.DEFAULT_WORKSPACE_ID.equals(workspace) ? cb.or(owned, cb.isNull(owner)) : owned;
        };
    }

    @Override
    public Page<AlertDefine> getAlertDefines(List<Long> defineIds, String search, String sort, String order, int pageIndex, int pageSize) {
        // parse translation content list
        List<String> searchList = Collections.emptyList();
        if (StringUtils.hasText(search)) {
            searchList = JsonUtil.fromJson(URLDecoder.decode(search, StandardCharsets.UTF_8), new TypeReference<>() {});
        }
        return getAlertDefines(defineIds, searchList, null, null, sort, order, pageIndex, pageSize);
    }

    @Override
    public Page<AlertDefine> getAlertDefines(List<Long> defineIds, List<String> searchTerms, String monitorType,
                                             Boolean enabled, String sort, String order,
                                             int pageIndex, int pageSize) {
        List<String> finalSearchList = searchTerms == null ? List.of() : List.copyOf(searchTerms);
        // build search condition
        Specification<AlertDefine> specification = (root, query, criteriaBuilder) -> {
            List<Predicate> andList = new ArrayList<>();
            if (defineIds != null && !defineIds.isEmpty()) {
                CriteriaBuilder.In<Long> inPredicate = criteriaBuilder.in(root.get("id"));
                for (long id : defineIds) {
                    inPredicate.value(id);
                }
                andList.add(inPredicate);
            }
            if (null != finalSearchList && !finalSearchList.isEmpty()) {
                List<Predicate> searchPredicates = new ArrayList<>();
                for (String searchContent : finalSearchList) {
                    searchContent = searchContent.toLowerCase();
                    Predicate predicate = criteriaBuilder.or(
                            criteriaBuilder.like(criteriaBuilder.lower(root.get("name")), "%" + searchContent + "%"),
                            criteriaBuilder.like(criteriaBuilder.lower(root.get("expr")), "%" + searchContent + "%"),
                            criteriaBuilder.like(criteriaBuilder.lower(root.get("labels")), "%" + searchContent + "%"),
                            criteriaBuilder.like(criteriaBuilder.lower(root.get("annotations")), "%" + searchContent + "%"),
                            criteriaBuilder.like(criteriaBuilder.lower(root.get("template")), "%" + searchContent + "%")
                    );
                    searchPredicates.add(predicate);
                }
                // all search keywords are connected with or
                andList.add(criteriaBuilder.or(searchPredicates.toArray(new Predicate[0])));
            }
            if (enabled != null) {
                andList.add(criteriaBuilder.equal(root.get("enable"), enabled));
            }
            if (StringUtils.hasText(monitorType)) {
                String appExpression = "%equals(__app__,\"" + monitorType.toLowerCase(Locale.ROOT) + "\")%";
                andList.add(criteriaBuilder.like(criteriaBuilder.lower(root.get("expr")), appExpression));
            }
            Predicate[] predicates = new Predicate[andList.size()];
            return criteriaBuilder.and(andList.toArray(predicates));
        };
        Sort sortExp = Sort.by(new Sort.Order(Sort.Direction.fromString(order), sort));
        PageRequest pageRequest = PageRequest.of(pageIndex, pageSize, sortExp);
        return alertDefineDao.findAll(visibleDefinitions().and(specification), pageRequest);
    }

    @Override
    public void export(List<Long> ids, String type, HttpServletResponse res) throws Exception {
        var imExportService = alertDefineImExportServiceMap.get(type);
        if (imExportService == null) {
            throw new IllegalArgumentException("not support export type: " + type);
        }
        var fileName = imExportService.getFileName();
        res.setHeader(HttpHeaders.CONTENT_TYPE, CONTENT_TYPE);
        res.setContentType(CONTENT_TYPE);
        res.setHeader(HttpHeaders.CONTENT_DISPOSITION, "attachment;filename=" + URLEncoder.encode(fileName, StandardCharsets.UTF_8));
        res.setHeader(HttpHeaders.ACCESS_CONTROL_EXPOSE_HEADERS, HttpHeaders.CONTENT_DISPOSITION);
        imExportService.exportConfig(res.getOutputStream(), ids);
    }

    @Override
    public void importConfig(MultipartFile file) throws Exception {

        var type = FileUtil.getFileType(file);
        var fileName = FileUtil.getFileName(file);
        if (!alertDefineImExportServiceMap.containsKey(type)) {
            throw new RuntimeException(ExportFileConstants.FILE + " " + fileName + " is not supported.");
        }
        var imExportService = alertDefineImExportServiceMap.get(type);
        imExportService.importConfig(file.getInputStream());
    }

    @Override
    public List<AlertDefine> getMetricsRealTimeAlertDefines() {
        List<AlertDefine> alertDefines = CacheFactory.getMetricsAlertDefineCache();
        if (alertDefines == null) {
            alertDefines = alertDefineDao.findAlertDefinesByTypeAndEnableTrue(CommonConstants.METRIC_ALERT_THRESHOLD_TYPE_REALTIME);
            CacheFactory.setMetricsAlertDefineCache(alertDefines);
        }
        return alertDefines;
    }

    @Override
    public List<AlertDefine> getLogRealTimeAlertDefines() {
        List<AlertDefine> alertDefines = CacheFactory.getLogAlertDefineCache();
        if (alertDefines == null) {
            alertDefines = alertDefineDao.findAlertDefinesByTypeAndEnableTrue(CommonConstants.LOG_ALERT_THRESHOLD_TYPE_REALTIME);
            CacheFactory.setLogAlertDefineCache(alertDefines);
        }
        return alertDefines;
    }

    @Override
    public List<Map<String, Object>> getDefinePreview(String datasource, String type, String expr) {
        return getDefinePreview(datasource, type, expr, null);
    }

    @Override
    public List<Map<String, Object>> getDefinePreview(String datasource, String type, String expr, String provider) {
        if (TelemetrySourceContext.isSelf() && !MetricAlertSource.supportsSelf(type, datasource, provider)) {
            throw new AlertExpressionException("Self preview requires the periodic Greptime PromQL provider.");
        }
        if (provider != null && !CommonConstants.METRIC_ALERT_THRESHOLD_TYPE_PERIODIC.equals(type)) {
            throw new AlertExpressionException("Provider binding is only supported for periodic metric previews.");
        }
        if (!StringUtils.hasText(expr) || !StringUtils.hasText(datasource) || !StringUtils.hasText(type)) {
            return Collections.emptyList();
        }
        List<Map<String, Object>> preview;
        switch (type) {
            case CommonConstants.METRIC_ALERT_THRESHOLD_TYPE_PERIODIC:
                preview = provider == null ? dataSourceService.calculatePreview(datasource, expr)
                        : dataSourceService.calculatePreview(datasource, expr, provider);
                break;
            case CommonConstants.LOG_ALERT_THRESHOLD_TYPE_PERIODIC:
                preview = LogWindowReader.DATASOURCE.equals(datasource) ? previewLogWindow(expr, null)
                        : dataSourceService.queryPreview(datasource, expr, type);
                break;
            case CommonConstants.TRACE_ALERT_THRESHOLD_TYPE_PERIODIC:
                List<Map<String, Object>> tracePreview = dataSourceService.queryPreview(datasource, expr, type);
                validateTracePreview(tracePreview);
                preview = tracePreview;
                break;
            case CommonConstants.LOG_ALERT_THRESHOLD_TYPE_REALTIME:
                preview = validateRealtimeExpressionPreview(type, expr);
                break;
            default:
                log.error("Get define preview unsupported type: {}", type);
                preview = Collections.emptyList();
                break;
        }
        if (preview == null || preview.size() <= CommonConstants.ALERT_PREVIEW_RESULT_LIMIT) {
            return preview == null ? Collections.emptyList() : preview;
        }
        return List.copyOf(preview.subList(0, CommonConstants.ALERT_PREVIEW_RESULT_LIMIT));
    }

    private LogWindowReader requireLogWindowReader() {
        if (logWindows == null) {
            throw new IllegalStateException("Log monitor reader unavailable.");
        }
        return logWindows;
    }

    @Override
    public List<Map<String, Object>> previewLogWindow(String expression, Long end) {
        var reading = requireLogWindowReader().read(AuthTokenRequestContext.currentAuthenticatedWorkspaceId(), expression,
                end == null ? System.currentTimeMillis() : end);
        return reading.previewRows();
    }

    private List<Map<String, Object>> validateRealtimeExpressionPreview(String type, String expr) {
        JexlExpression expression;
        try {
            expression = JexlExpressionRunner.compile(expr);
        } catch (Exception e) {
            throw new AlertExpressionException("Realtime alert expression is invalid: " + e.getMessage());
        }
        if (!CommonConstants.LOG_ALERT_THRESHOLD_TYPE_REALTIME.equals(type)) {
            return validationPreviewRow(type);
        }
        return previewRealtimeLogSamples(type, expression);
    }

    private List<Map<String, Object>> previewRealtimeLogSamples(String type, JexlExpression expression) {
        long endTime = System.currentTimeMillis();
        long startTime = endTime - REALTIME_LOG_PREVIEW_WINDOW_MS;
        List<Map<String, Object>> rows = new ArrayList<>(REALTIME_LOG_PREVIEW_MATCH_LIMIT);
        for (HistoryDataReader historyDataReader : historyDataReaders) {
            try {
                List<LogEntry> candidates = historyDataReader.queryLogsByMultipleConditionsWithPagination(
                        startTime, endTime, null, null, null, null, null,
                        0, REALTIME_LOG_PREVIEW_CANDIDATE_LIMIT);
                for (LogEntry candidate : candidates == null ? Collections.<LogEntry>emptyList() : candidates) {
                    if (matchesRealtimeLogExpression(expression, candidate)) {
                        rows.add(toRealtimeLogPreviewRow(type, candidate));
                        if (rows.size() >= REALTIME_LOG_PREVIEW_MATCH_LIMIT) {
                            return rows;
                        }
                    }
                }
            } catch (UnsupportedOperationException ex) {
                // Try the next reader. Not every history store supports log preview queries.
            }
        }
        return rows;
    }

    private boolean matchesRealtimeLogExpression(JexlExpression expression, LogEntry logEntry) {
        if (logEntry == null) {
            return false;
        }
        try {
            Object result = JexlExpressionRunner.evaluate(expression, Map.of("log", logEntry));
            return Boolean.TRUE.equals(result);
        } catch (RuntimeException ex) {
            return false;
        }
    }

    private Map<String, Object> toRealtimeLogPreviewRow(String type, LogEntry logEntry) {
        Map<String, Object> row = new HashMap<>();
        row.put("preview_mode", "log_sample");
        row.put("type", type);
        if (logEntry.getTimeUnixNano() != null) {
            row.put("timeUnixNano", logEntry.getTimeUnixNano());
        }
        if (logEntry.getSeverityText() != null) {
            row.put("severityText", logEntry.getSeverityText());
        }
        if (logEntry.getBody() != null) {
            row.put("body", String.valueOf(logEntry.getBody()));
        }
        if (logEntry.getTraceId() != null) {
            row.put("traceId", logEntry.getTraceId());
        }
        if (logEntry.getSpanId() != null) {
            row.put("spanId", logEntry.getSpanId());
        }
        return row;
    }

    private List<Map<String, Object>> validationPreviewRow(String type) {
        return List.of(Map.of(
                "preview_mode", "expression_validation",
                "type", type,
                "status", "valid"
        ));
    }

    private void validateTracePreview(List<Map<String, Object>> tracePreview) {
        if (tracePreview == null || tracePreview.isEmpty()) {
            return;
        }
        boolean hasMissingValueColumn = tracePreview.stream()
                .anyMatch(row -> !row.containsKey("__value__"));
        if (hasMissingValueColumn) {
            throw new AlertExpressionException("Trace alert preview SQL must return __value__ column");
        }
    }

    @Override
    public List<AlertDefine> getAlertDefinesByType(String type) {
        if (!StringUtils.hasText(type)) {
            throw new IllegalArgumentException("Alert definition type cannot be null or empty");
        }

        switch (type) {
            case CommonConstants.METRIC_ALERT_THRESHOLD_TYPE_REALTIME:
            case CommonConstants.METRIC_ALERT_THRESHOLD_TYPE_PERIODIC:
            case CommonConstants.LOG_ALERT_THRESHOLD_TYPE_REALTIME:
            case CommonConstants.LOG_ALERT_THRESHOLD_TYPE_PERIODIC:
            case CommonConstants.TRACE_ALERT_THRESHOLD_TYPE_PERIODIC:
                // Valid type, proceed with query
                break;
            default:
                throw new IllegalArgumentException("Unsupported alert definition type: " + type);
        }

        // Query enabled alert definitions by type
        return alertDefineDao.findAlertDefinesByTypeAndEnableTrue(type);
    }
}
