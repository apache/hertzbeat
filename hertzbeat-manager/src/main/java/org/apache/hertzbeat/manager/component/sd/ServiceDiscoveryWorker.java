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

package org.apache.hertzbeat.manager.component.sd;

import com.google.common.collect.Maps;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.arrow.RowWrapper;
import org.apache.hertzbeat.common.entity.manager.CollectorMonitorBind;
import org.apache.hertzbeat.common.entity.manager.Monitor;
import org.apache.hertzbeat.common.entity.manager.MonitorBind;
import org.apache.hertzbeat.common.entity.manager.Param;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.common.queue.CommonDataQueue;
import org.apache.hertzbeat.common.support.exception.CommonDataQueueUnknownException;
import org.apache.hertzbeat.common.runtime.ConditionalOnNormalBusinessRuntime;
import org.apache.hertzbeat.common.util.BackoffUtils;
import org.apache.hertzbeat.common.util.ExponentialBackoff;
import org.apache.hertzbeat.manager.dao.CollectorMonitorBindDao;
import org.apache.hertzbeat.manager.dao.MonitorBindDao;
import org.apache.hertzbeat.manager.dao.MonitorDao;
import org.apache.hertzbeat.manager.dao.ParamDao;
import org.apache.hertzbeat.manager.maintenance.MetadataMaintenanceParticipant;
import org.apache.hertzbeat.manager.maintenance.MetadataMaintenancePhase;
import org.apache.hertzbeat.manager.scheduler.ManagerWorkerPool;
import org.apache.hertzbeat.manager.service.MonitorService;
import org.apache.hertzbeat.manager.service.entity.MonitorWorkspace;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/**
 * Service Discovery Worker
 */
@Slf4j
@Component
@ConditionalOnNormalBusinessRuntime
@Order(100)
public class ServiceDiscoveryWorker
        implements InitializingBean, DisposableBean, MetadataMaintenanceParticipant {

    private static final String FILED_HOST = "host";
    private static final String FILED_PORT = "port";
    private final MonitorService monitorService;
    private final ParamDao paramDao;
    private final MonitorDao monitorDao;
    private final MonitorBindDao monitorBindDao;
    private final CollectorMonitorBindDao collectorMonitorBindDao;
    private final CommonDataQueue dataQueue;
    private final ManagerWorkerPool workerPool;
    private final ServiceDiscoveryMaintenanceGate maintenanceGate = new ServiceDiscoveryMaintenanceGate();

    public ServiceDiscoveryWorker(MonitorService monitorService, ParamDao paramDao, MonitorDao monitorDao,
                                  MonitorBindDao monitorBindDao, CollectorMonitorBindDao collectorMonitorBindDao,
                                  CommonDataQueue dataQueue, ManagerWorkerPool workerPool) {
        this.monitorService = monitorService;
        this.paramDao = paramDao;
        this.monitorDao = monitorDao;
        this.monitorBindDao = monitorBindDao;
        this.collectorMonitorBindDao = collectorMonitorBindDao;
        this.dataQueue = dataQueue;
        this.workerPool = workerPool;
    }

    @Override
    public void afterPropertiesSet() {
        workerPool.executeLongRunning(new SdUpdateTask());
    }

    @Override
    public String participantId() {
        return "service-discovery";
    }

    @Override
    public void quiesce(Duration timeout) {
        maintenanceGate.quiesce(timeout);
    }

    @Override
    public void resume() {
        maintenanceGate.resume();
    }

    MetadataMaintenancePhase maintenancePhase() {
        return maintenanceGate.phase();
    }

    @Override
    public void destroy() {
        maintenanceGate.stop();
    }

    void reconcile(CollectRep.MetricsData metricsData) {
        // A failed collection is not an empty snapshot of the discovered targets.
        if (metricsData.getCode() != CollectRep.Code.SUCCESS) {
            return;
        }
        Monitor parent = monitorDao.findById(metricsData.getId()).orElse(null);
        if (parent == null || !StringUtils.hasText(parent.getWorkspaceId())
                || !StringUtils.hasText(parent.getScrape()) || CommonConstants.SCRAPE_STATIC.equals(parent.getScrape())
                || parent.getStatus() == CommonConstants.MONITOR_PAUSED_CODE) {
            return;
        }
        MonitorWorkspace.runAsWorker(parent.getWorkspaceId(), () -> reconcileChildren(parent, metricsData));
    }

    private void reconcileChildren(Monitor mainMonitor, CollectRep.MetricsData metricsData) {
        Long monitorId = mainMonitor.getId();
        // collector
        final Optional<CollectorMonitorBind> collectorBind = collectorMonitorBindDao.findCollectorMonitorBindByMonitorId(monitorId);
        String collector = collectorBind.map(CollectorMonitorBind::getCollector).orElse(null);
        // params
        List<Param> mainMonitorParams = paramDao.findParamsByMonitorId(monitorId);
        final Map<String, MonitorBind> subMonitorBindMap = monitorBindDao.findMonitorBindsByBizId(monitorId)
                .stream().collect(Collectors.toMap(MonitorBind::getKeyStr, item -> item));
        Set<Long> existing = subMonitorBindMap.values().stream().map(MonitorBind::getMonitorId)
                .collect(Collectors.toSet());
        if (!existing.isEmpty() && monitorDao.countByWorkspaceIdAndIdIn(MonitorWorkspace.current(), existing) != existing.size()) {
            throw new IllegalArgumentException("Monitor not found");
        }
        RowWrapper rowWrapper = metricsData.readRow();
        Map<String, String> fieldsValue = Maps.newHashMapWithExpectedSize(8);
        String defaultPort = mainMonitorParams.stream()
                .filter(param -> FILED_PORT.equals(param.getField()))
                .findFirst()
                .map(Param::getParamValue)
                .orElse("");
        while (rowWrapper.hasNextRow()) {
            rowWrapper = rowWrapper.nextRow();
            fieldsValue.clear();
            rowWrapper.cellStream().forEach(cell -> {
                String value = cell.getValue();
                fieldsValue.put(cell.getField().getName(), value);
            });
            final String host = fieldsValue.get(FILED_HOST);
            final String port = Optional.ofNullable(fieldsValue.get(FILED_PORT))
                    .filter(p -> !p.isEmpty())
                    .orElse(defaultPort);
            final String keyStr = host + ":" + port;
            final String instance = port.isEmpty() ? host : host + ":" + port;
            if (subMonitorBindMap.containsKey(keyStr)) {
                subMonitorBindMap.remove(keyStr);
                continue;
            }
            Monitor newMonitor = mainMonitor.clone();
            newMonitor.setId(null);
            newMonitor.setInstance(instance);
            newMonitor.setName(newMonitor.getName() + "-" + host + ":" + port);
            newMonitor.setScrape(CommonConstants.SCRAPE_STATIC);
            newMonitor.setGmtCreate(LocalDateTime.now());
            newMonitor.setGmtUpdate(LocalDateTime.now());
            // replace host port
            List<Param> newParams = new LinkedList<>();
            for (Param param : mainMonitorParams) {
                Param newParam = param.clone();
                newParam.setId(null);
                newParam.setGmtUpdate(null);
                newParam.setGmtCreate(null);
                if (FILED_HOST.equals(newParam.getField())) {
                    newParam.setParamValue(host);
                } else if (FILED_PORT.equals(newParam.getField())) {
                    newParam.setParamValue(port);
                }
                newParams.add(newParam);
            }
            monitorService.addMonitor(newMonitor, newParams, collector, null);
            MonitorBind monitorBind = MonitorBind.builder()
                    .bizId(monitorId)
                    .monitorId(newMonitor.getId())
                    .keyStr(keyStr)
                    .build();
            monitorBindDao.save(monitorBind);
        }
        // hostMonitorMap only contains monitors which are already existed but not in service discovery data
        // due to monitors that coincide with service discovery data are removed.
        // Thus, all monitors still in hostMonitorMap need to be cancelled.
        final Set<Long> needCancelMonitorIdSet = subMonitorBindMap.values().stream()
                .map(MonitorBind::getMonitorId).collect(Collectors.toSet());
        monitorService.deleteMonitors(needCancelMonitorIdSet);
    }

    private class SdUpdateTask implements Runnable {
        @Override
        public void run() {
            ExponentialBackoff backoff = new ExponentialBackoff(50L, 1000L);
            while (!Thread.currentThread().isInterrupted()) {
                CollectRep.MetricsData polledData;
                try {
                    maintenanceGate.beforePoll();
                    polledData = dataQueue.pollServiceDiscoveryData();
                } catch (InterruptedException interruptedException) {
                    if (maintenanceGate.pollInterrupted()) {
                        Thread.interrupted();
                        continue;
                    }
                    Thread.currentThread().interrupt();
                    break;
                } catch (RuntimeException exception) {
                    boolean clearMaintenanceInterrupt = maintenanceGate.pollCompleted(false);
                    if (clearMaintenanceInterrupt) {
                        Thread.interrupted();
                    }
                    if (exception instanceof CommonDataQueueUnknownException) {
                        if (!BackoffUtils.shouldContinueAfterBackoff(backoff)) {
                            break;
                        }
                    } else {
                        log.error(exception.getMessage(), exception);
                    }
                    continue;
                }
                boolean clearMaintenanceInterrupt = maintenanceGate.pollCompleted(polledData != null);
                if (clearMaintenanceInterrupt) {
                    Thread.interrupted();
                }
                try (final CollectRep.MetricsData metricsData = polledData) {
                    if (metricsData == null) {
                        continue;
                    }
                    backoff.reset();
                    reconcile(metricsData);
                } catch (CommonDataQueueUnknownException ue) {
                    if (!BackoffUtils.shouldContinueAfterBackoff(backoff)) {
                        break;
                    }
                } catch (Exception exception) {
                    log.error(exception.getMessage(), exception);
                } finally {
                    if (polledData != null) {
                        maintenanceGate.workCompleted();
                    }
                }
            }
        }
    }
}
