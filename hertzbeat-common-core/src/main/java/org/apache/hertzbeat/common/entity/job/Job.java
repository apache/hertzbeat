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

package org.apache.hertzbeat.common.entity.job;

import com.fasterxml.jackson.annotation.JsonIgnore;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentLinkedDeque;
import java.util.stream.Collectors;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.common.util.JsonUtil;

/**
 * Collect task details.
 */
@Data
@AllArgsConstructor
@NoArgsConstructor
@Builder
@Slf4j
public class Job {

    /**
     * Task Job id.
     */
    private long id;
    /**
     * Tenant id.
     */
    private long tenantId = 0;
    /**
     * Monitoring Task ID.
     */
    private long monitorId;
    /**
     * metadata info bind with this job
     * eg: instancename, instancehost
     */
    private Map<String, String> metadata;
    /**
     * bind labels.
     */
    private Map<String, String> labels;
    /**
     * bind annotations.
     */
    private Map<String, String> annotations;
    /**
     * Is hide this app in main menus layout, only for app type, default true.
     */
    private boolean hide = true;
    /**
     * Large categories of monitoring
     * service-application service monitoring db-database
     * monitoring custom-custom monitoring os-operating system monitoring...
     */
    private String category;
    /**
     * Type of monitoring eg: linux | mysql | jvm.
     */
    private String app;
    /**
     * The internationalized name of the monitoring type
     * PING CONNECT.
     */
    private Map<String, String> name;
    /**
     * The description and help of the monitoring type
     * PING CONNECT - You can use the IP address or
     * domain address of the peer service to monitor the PING connectivity between the local network and the peer network.
     */
    private Map<String, String> help;
    /**
     * The monitor help link.
     */
    private Map<String, String> helpLink;
    /**
     * Task dispatch start timestamp.
     */
    private long timestamp;
    /**
     * Default task collection time interval (unit: second) eg: 30,60,600.
     */
    private long defaultInterval = 600L;
    /**
     * Explicit refresh delays used for one-time overrides and fallback schedules.
     */
    private ConcurrentLinkedDeque<Long> intervals;

    /**
     * Collector-only periods used to generate the next refresh delay lazily.
     */
    @JsonIgnore
    private transient long[] metricsSchedulePeriods;

    /**
     * Collector-only time remaining until each metric period is due.
     */
    @JsonIgnore
    private transient long[] metricsScheduleRemaining;
    /**
     * Whether it is a recurring periodic task true is yes, false is no.
     */
    private boolean isCyclic = false;
    /**
     * monitor input need params.
     */
    private List<RuntimeParamDefine> params;
    /**
     * Metrics configuration eg: cpu memory.
     */
    private List<Metrics> metrics;
    /**
     * Monitoring configuration parameter properties and values eg: username password timeout host.
     */
    private List<Configmap> configmap;
    /**
     * Whether it is a service discovery job, true is yes, false is no.
     */
    private boolean isSd = false;

    /**
     * Whether to use the Prometheus proxy.
     */
    private boolean prometheusProxyMode = false;

    /**
     * Scheduling type: interval or cron.
     */
    private String scheduleType = "interval";

    /**
     * Cron expression for scheduling, used when scheduleType is "cron".
     */
    private String cronExpression = null;

    /**
     * the collect data response metrics as env configmap for other collect use. ^o^xxx^o^
     */
    @JsonIgnore
    private Map<String, Configmap> envConfigmaps;

    /**
     * Collector-local UUID shared by HTTP payloads within one collection cycle.
     */
    @JsonIgnore
    private transient String collectionUuid;

    /**
     * collector use - timestamp when the task was scheduled by the time wheel.
     */
    @JsonIgnore
    private transient long dispatchTime;

    /**
     * collector usage - metric group task execution priority view
     * 0 - availability
     * 1 - cpu | memory
     * 2 - health
     * 3 - otherMetrics
     * ....
     * 126 - otherMetrics
     * 127 - lastPriorMetrics
     */
    @JsonIgnore
    private transient LinkedList<Set<Metrics>> priorMetrics;

    /**
     * collector use - Temporarily store one-time task metrics response data.
     */
    @JsonIgnore
    private transient List<CollectRep.MetricsData> responseDataTemp;

    /**
     * collector use - construct to initialize metrics execution view.
     */
    public synchronized void constructPriorMetrics() {
        // The timer schedules the next cycle from dispatchTime. Use the same clock sample here,
        // so dispatch overhead cannot make a group ineligible when the next cycle is on time.
        long now = dispatchTime > 0 ? dispatchTime : System.currentTimeMillis();
        Map<Byte, List<Metrics>> currentCollectMetrics = metrics.stream()
                .filter(metrics -> (now >= metrics.getCollectTime() + metrics.getInterval() * 1000))
                .peek(metric -> {
                    metric.setCollectTime(now);
                    // Determine whether to configure aliasFields If not, configure the default
                    if ((metric.getAliasFields() == null || metric.getAliasFields().isEmpty()) && metric.getFields() != null) {
                        metric.setAliasFields(metric.getFields().stream().map(Metrics.Field::getField).collect(Collectors.toList()));
                    }
                    // Set the default metrics execution priority, if not filled, the default last priority
                    if (metric.getPriority() == null) {
                        metric.setPriority(Byte.MAX_VALUE);
                    }
                })
                .collect(Collectors.groupingBy(Metrics::getPriority));
        // the current collect metrics can not empty, if empty, add a default availability metrics
        // due the metric collect is trigger by the previous metric collect
        if (currentCollectMetrics.isEmpty()) {
            Optional<Metrics> defaultMetricOption = metrics.stream().filter(metric -> metric.getPriority() == 0).findFirst();
            if (defaultMetricOption.isPresent()) {
                Metrics defaultMetric = defaultMetricOption.get();
                defaultMetric.setCollectTime(now);
                currentCollectMetrics.put((byte) 0, Collections.singletonList(defaultMetric));
            } else {
                log.error("metrics must has one priority 0 metrics at least.");
            }
        }
        // Construct a linked list of task execution order of the metrics
        priorMetrics = new LinkedList<>();
        currentCollectMetrics.values().forEach(metric -> {
            Set<Metrics> metricsSet = Collections.synchronizedSet(new HashSet<>(metric));
            priorMetrics.add(metricsSet);
        });
        priorMetrics.sort(Comparator.comparing(e -> {
            Optional<Metrics> metric = e.stream().findAny();
            if (metric.isPresent()) {
                return metric.get().getPriority();
            }
            return Byte.MAX_VALUE;
        }));
        envConfigmaps = new HashMap<>(8);
        collectionUuid = UUID.randomUUID().toString();
    }

    /**
     * collector use - to get the next set of priority metric group tasks.
     *
     * @param metrics Current Metrics
     * @param first   Is it the first time to get
     * @return Metrics Tasks
     * Returning null means: the job has been completed, and the collection of all metrics has ended
     * Returning the empty set metrics that there are still metrics collection tasks at the current
     * level that have not been completed,and the next level metrics task collection cannot be performed.
     * The set returned empty means that there are still indicator collection tasks unfinished at the current level,
     * and the task collection at the next level cannot be carried out
     * Returns a set of data representation: get the next set of priority index collcet tasks
     */
    public synchronized Set<Metrics> getNextCollectMetrics(Metrics metrics, boolean first) {
        if (priorMetrics == null || priorMetrics.isEmpty()) {
            return null;
        }
        Set<Metrics> metricsSet = priorMetrics.peek();
        if (first) {
            if (metricsSet.isEmpty()) {
                log.error("metrics must has one [availability] metrics at least.");
            }
            return metricsSet;
        }
        if (metrics == null) {
            log.error("metrics can not null when not first get");
            return null;
        }
        if (!metricsSet.remove(metrics)) {
            log.warn("Job {} appId {} app {} metrics {} remove empty error in priorMetrics.",
                    id, monitorId, app, metrics.getName());
        }
        if (metricsSet.isEmpty()) {
            priorMetrics.poll();
            if (priorMetrics.isEmpty()) {
                return null;
            }
            Set<Metrics> source = priorMetrics.peek();
            return new HashSet<>(source);
        }
        return Collections.emptySet();
    }

    public void addCollectMetricsData(CollectRep.MetricsData metricsData) {
        if (responseDataTemp == null) {
            responseDataTemp = new LinkedList<>();
        }
        responseDataTemp.add(metricsData);
    }

    public Map<String, Configmap> getEnvConfigmaps() {
        return envConfigmaps;
    }

    public void addEnvConfigmaps(Map<String, Configmap> envConfigmaps) {
        if (this.envConfigmaps == null) {
            this.envConfigmaps = envConfigmaps;
        } else {
            this.envConfigmaps.putAll(envConfigmaps);
        }
    }

    @Override
    public Job clone() {
        // deep clone
        return JsonUtil.fromJson(JsonUtil.toJson(this), getClass());
    }

    public void initIntervals() {
        List<Long> metricsIntervals = new LinkedList<>();
        for (Metrics metrics: getMetrics()) {
            metrics.setCollectTime(0L);
            if (metrics.getInterval() <= 0) {
                metrics.setInterval(defaultInterval);
            }
            if (!metricsIntervals.contains(metrics.getInterval())) {
                metricsIntervals.add(metrics.getInterval());
            }
        }
        generateMetricsIntervals(metricsIntervals);
    }

    /**
     * The greatest common divisor.
     */
    public static long gcd(long a, long b) {
        while (b != 0) {
            long temp = b;
            b = a % b;
            a = temp;
        }
        return a;
    }

    /**
     * The least common multiple.
     */
    public static long lcm(List<Long> array) {
        if (array != null && !array.isEmpty()) {
            long result = array.get(0);
            for (int i = 1; i < array.size(); i++) {
                result = Math.multiplyExact(result / gcd(result, array.get(i)), array.get(i));
            }
            return result;
        }
        return 0;
    }

    /**
     * @param metricsIntervals A unique list composed of intervals for all metrics
     * Generate a list of refresh intervals for metric collection.
     */
    public synchronized void generateMetricsIntervals(List<Long> metricsIntervals) {
        long[] periods = metricsIntervals == null
                ? new long[0]
                : metricsIntervals.stream()
                        .filter(Objects::nonNull)
                        .mapToLong(Long::longValue)
                        .filter(interval -> interval > 0)
                        .distinct()
                        .sorted()
                        .toArray();
        if (periods.length == 0) {
            metricsSchedulePeriods = null;
            metricsScheduleRemaining = null;
            intervals = new ConcurrentLinkedDeque<>(List.of(Math.max(1L, defaultInterval)));
            return;
        }
        metricsSchedulePeriods = periods;
        metricsScheduleRemaining = periods.clone();
        intervals = null;
    }

    public synchronized void setIntervals(ConcurrentLinkedDeque<Long> intervals) {
        this.intervals = intervals;
        metricsSchedulePeriods = null;
        metricsScheduleRemaining = null;
    }

    public synchronized long getInterval() {
        if (metricsScheduleRemaining != null && metricsSchedulePeriods != null
                && metricsScheduleRemaining.length == metricsSchedulePeriods.length
                && metricsScheduleRemaining.length > 0) {
            long nextInterval = Long.MAX_VALUE;
            for (long remaining : metricsScheduleRemaining) {
                nextInterval = Math.min(nextInterval, remaining);
            }
            if (nextInterval > 0) {
                for (int i = 0; i < metricsScheduleRemaining.length; i++) {
                    metricsScheduleRemaining[i] -= nextInterval;
                    if (metricsScheduleRemaining[i] == 0) {
                        metricsScheduleRemaining[i] = metricsSchedulePeriods[i];
                    }
                }
                return nextInterval;
            }
        }
        if (this.intervals != null && !this.intervals.isEmpty()) {
            Long interval = this.intervals.removeFirst();
            if (interval != null) {
                this.intervals.addLast(interval);
                return interval;
            }
        }
        return getDefaultInterval();
    }
}
