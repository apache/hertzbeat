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

package org.apache.hertzbeat.manager.service.entity;

import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.observability.shared.query.ObservabilityQueryRequestException;
import org.apache.hertzbeat.warehouse.repository.GreptimeFrontendImpact;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Applies the service catalog's authenticated identity and time window to browser evidence. */
@Service
@RequiredArgsConstructor
public class ServiceFrontendImpactService {
    private final ObservedServiceCatalog catalog;
    private final ObjectProvider<GreptimeFrontendImpact> source;

    /** Reads one service's frontend impact. */
    public GreptimeFrontendImpact.Result read(long start, long end, String name, String namespace, String environment,
                                               String journey, String operation, String view) {
        var scope = catalog.serviceScope(start, end, name, namespace, environment);
        GreptimeFrontendImpact.Filters filters;
        try {
            filters = new GreptimeFrontendImpact.Filters(journey, operation, view);
        } catch (IllegalArgumentException invalid) {
            throw new ObservabilityQueryRequestException();
        }
        try {
            return source.getObject().read(scope, filters);
        } catch (RuntimeException failure) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Service frontend impact unavailable", failure);
        }
    }
}
