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

package org.apache.hertzbeat.manager.controller;

import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;

import jakarta.validation.Valid;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Bucket;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.pojo.dto.EntityServicePerformancePage;
import org.apache.hertzbeat.manager.service.entity.ObservedServiceCatalog;
import org.apache.hertzbeat.observability.traces.service.RequestTimeBreakdown;
import org.apache.hertzbeat.warehouse.repository.GreptimeDependencyResources;
import org.apache.hertzbeat.warehouse.repository.GreptimeEndpointDependencies;
import org.apache.hertzbeat.warehouse.repository.GreptimeEndpointFlow;
import org.apache.hertzbeat.warehouse.repository.GreptimeDependencyTrends;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Workspace-bound reads and explicit catalog registration. */
@RestController
@RequestMapping("/api/entities/services/observations")
@RequiredArgsConstructor
public class ObservedServiceController {
    private final ObservedServiceCatalog catalog;

    @GetMapping("/directory")
    public Message<EntityServicePerformancePage> list(@RequestParam long start, @RequestParam long end,
            @RequestParam(required = false) String signal, @RequestParam(required = false) String search, @RequestParam(required = false) String environment,
            @RequestParam(required = false) String serviceName, @RequestParam(required = false) String serviceNamespace,
            @RequestParam(defaultValue = "errorCount") String sort, @RequestParam(defaultValue = "desc") String order,
            @RequestParam(defaultValue = "0") int pageIndex, @RequestParam(defaultValue = "10") int pageSize,
            @RequestParam(required = false) String groupBy, @RequestParam(required = false) String serviceSelection) {
        return Message.success(catalog.list(start, end, search, environment, serviceName, serviceNamespace, sort, order,
                pageIndex, pageSize, signal, groupBy, serviceSelection));
    }

    @GetMapping("/map")
    public Message<ObservedServiceCatalog.MapProfiles> map(@RequestParam long start, @RequestParam long end,
            @RequestParam(required = false) String environment, @RequestParam(defaultValue = "true") boolean hideInternal) {
        return Message.success(catalog.mapProfiles(start, end, environment, hideInternal));
    }

    /** A bounded selection of exact service identities visible on a map. */
    public record ProfileRequest(long start, long end, Boolean hideInternal, List<GreptimeDependencyTrends.Endpoint> services) {
    }

    @PostMapping("/map/profiles")
    public Message<ObservedServiceCatalog.MapProfiles> exactMap(@RequestBody ProfileRequest request) {
        return Message.success(catalog.exactMapProfiles(request.start(), request.end(), request.services(), !Boolean.FALSE.equals(request.hideInternal())));
    }

    @GetMapping("/trend")
    public Message<List<Bucket>> trend(
            @RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
            @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment,
            @RequestParam(required = false) String targetName, @RequestParam(required = false) String targetNamespace,
            @RequestParam(required = false) String targetEnvironment,
            @RequestParam(required = false) @Size(min = 1, max = 64) String peerTechnology,
            @RequestParam(required = false) @Size(min = 1, max = 64) String peerBasis,
            @RequestParam(defaultValue = "true") boolean hideInternal) {
        return Message.success(catalog.trend(start, end, serviceName, serviceNamespace, environment,
                targetName, targetNamespace, targetEnvironment, peerTechnology, peerBasis, hideInternal));
    }

    /** Dependency rows currently displayed for one time range. */
    public record DependencyRequest(long start, long end, Boolean hideInternal, List<GreptimeDependencyTrends.Call> calls) {
    }

    @PostMapping("/dependency-trends")
    public Message<List<GreptimeDependencyTrends.Bucket>> dependencyTrends(@RequestBody DependencyRequest request) {
        return Message.success(catalog.dependencyTrends(request.start(), request.end(),
                !Boolean.FALSE.equals(request.hideInternal()), request.calls()));
    }

    /** Resource pagination is independent of graph continuation and trend buckets. */
    public record ResourceRequest(long start, long end, Boolean hideInternal, GreptimeDependencyTrends.Call call,
                                  GreptimeDependencyResources.Sort sort, int page, String groupBy, String search) {
    }

    @PostMapping("/dependency-resources")
    public Message<GreptimeDependencyResources.Page> resources(@RequestBody ResourceRequest request) {
        return Message.success(catalog.dependencyResources(request.start(), request.end(), request.call(),
                !Boolean.FALSE.equals(request.hideInternal()), request.sort(), request.page(), request.groupBy(), request.search()));
    }

    @GetMapping("/operations")
    public Message<GreptimeDependencyResources.Page> operations(
            @RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
            @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "server") GreptimeDependencyResources.Population population) {
        return Message.success(catalog.operations(start, end, serviceName, serviceNamespace, environment, page, population));
    }

    @GetMapping("/operation-latency")
    public Message<GreptimeDependencyResources.LatencyDistribution> endpointLatency(
            @RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
            @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment,
            @RequestParam(required = false) String traceId, @RequestParam(required = false) String spanId,
            @RequestParam(required = false) String endpointResource) {
        return Message.success(catalog.endpointLatency(start, end, serviceName, serviceNamespace, environment, traceId, spanId, endpointResource));
    }

    @GetMapping("/operation-requests")
    public Message<GreptimeDependencyResources.RequestPage> endpointRequests(
            @RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
            @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment,
            @RequestParam String traceId, @RequestParam String spanId, @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "false") boolean errorsOnly) {
        return Message.success(catalog.endpointRequests(start, end, serviceName, serviceNamespace, environment,
                traceId, spanId, page, errorsOnly));
    }

    /** Saved charts carry the full canonical resource, which can exceed a URL's encoded length. */
    public record EndpointChartRequest(long start, long end, @NotBlank String serviceName, String serviceNamespace,
                                       String environment, @NotNull String endpointResource) { }

    @PostMapping("/operation-latency")
    public Message<GreptimeDependencyResources.LatencyDistribution> savedEndpointLatency(@Valid @RequestBody EndpointChartRequest chart) {
        return Message.success(catalog.endpointLatency(chart.start(), chart.end(), chart.serviceName(), chart.serviceNamespace(),
                chart.environment(), null, null, chart.endpointResource()));
    }

    @PostMapping("/request-time")
    public Message<RequestTimeBreakdown> savedEndpointTime(@Valid @RequestBody EndpointChartRequest chart) {
        return Message.success(catalog.requestTime(chart.start(), chart.end(), chart.serviceName(), chart.serviceNamespace(),
                chart.environment(), null, null, chart.endpointResource()));
    }

    @GetMapping("/request-time")
    public Message<RequestTimeBreakdown> requestTime(
            @RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
            @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment,
            @RequestParam(required = false) String traceId, @RequestParam(required = false) String spanId,
            @RequestParam(required = false) String endpointResource) {
        return Message.success(catalog.requestTime(start, end, serviceName, serviceNamespace, environment, traceId, spanId, endpointResource));
    }

    @GetMapping("/operation-flow")
    public Message<GreptimeEndpointFlow> endpointFlow(
            @RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
            @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment,
            @RequestParam String traceId, @RequestParam String spanId) {
        return Message.success(catalog.endpointFlow(start, end, serviceName, serviceNamespace, environment, traceId, spanId));
    }

    @GetMapping("/operation-dependencies")
    public Message<GreptimeEndpointDependencies.Page> endpointDependencies(
            @RequestParam long start, @RequestParam long end, @RequestParam String serviceName,
            @RequestParam(required = false) String serviceNamespace, @RequestParam(required = false) String environment,
            @RequestParam String traceId, @RequestParam String spanId,
            @RequestParam String direction, @RequestParam(defaultValue = "0") int page) {
        return Message.success(catalog.endpointDependencies(start, end, serviceName, serviceNamespace, environment,
                traceId, spanId, direction, page));
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Message<Void>> observationFailure(ResponseStatusException failure) {
        String reason = failure.getReason() == null ? "Service observations unavailable" : failure.getReason();
        return ResponseEntity.status(failure.getStatusCode()).body(Message.fail(FAIL_CODE, reason));
    }
}
