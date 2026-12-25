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

package org.apache.hertzbeat.collector.runtime.otel;

import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.FailureCode;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.ObservedLong;
import org.apache.hertzbeat.common.entity.dto.ManagedOtelRuntimeStatus.ValueState;

/** Correlates log entries and monotonic counters for a single exporter signal in one runtime. */
final class OtelRuntimeExporterHealth {

    private long failed;
    private long sent;
    private long rejected;
    private boolean backendUnavailable;
    private boolean enqueueFailed;
    private boolean authenticationFailed;
    private boolean requireSuccess;
    private boolean previousRejection;
    private boolean previousFailure;
    private FailureCode pending = FailureCode.NONE;

    void observe(OtelRuntimeDiagnosticsReader.Diagnostics diagnostics, String signal, ObservedLong size,
                 ObservedLong sendFailed, ObservedLong successful, ObservedLong enqueue) {
        enqueueFailed = advanced(enqueue, rejected);
        rejected = value(enqueue, rejected);
        // A partial scrape may advance the shared log cursor. Keep only diagnostics explicitly
        // attributed to this missing exporter. Its counters will still advance on the next sample.
        if (!available(size)) {
            pending = diagnostics.signals().getOrDefault(signal, pending);
            return;
        }
        FailureCode diagnostic = diagnostics.failureFor(signal);
        if (diagnostic == FailureCode.NONE) {
            diagnostic = pending;
        }
        pending = FailureCode.NONE;
        boolean newFailure = advanced(sendFailed, failed);
        boolean success = advanced(successful, sent);
        boolean denied = diagnostic == FailureCode.AUTHENTICATION_FAILED;
        boolean queued = size.value() > 0;
        boolean drained = size.value() == 0;
        if (drained) {
            backendUnavailable = false;
        } else if (queued && (newFailure || diagnostic == FailureCode.BACKEND_UNAVAILABLE)) {
            backendUnavailable = true;
        }

        // A 401 can dequeue the rejected batch immediately. The counter and its diagnostic may
        // straddle adjacent scrapes. Only a subsequent successful send on this signal clears it.
        if (newFailure && (denied || previousRejection || authenticationFailed) || denied && previousFailure) {
            authenticationFailed = true;
            requireSuccess = true;
        } else if (denied && queued) {
            authenticationFailed = true;
        } else {
            if (success) {
                requireSuccess = false;
            }
            if (drained && !requireSuccess) {
                authenticationFailed = false;
            }
        }
        previousRejection = denied;
        previousFailure = newFailure;
        failed = value(sendFailed, failed);
        sent = value(successful, sent);
    }

    boolean backendUnavailable() {
        return backendUnavailable;
    }

    boolean authenticationFailed() {
        return authenticationFailed;
    }

    boolean enqueueFailed() {
        return enqueueFailed;
    }

    private boolean advanced(ObservedLong current, long previous) {
        return available(current) && current.value() > previous;
    }

    private long value(ObservedLong current, long previous) {
        return available(current) ? current.value() : previous;
    }

    private boolean available(ObservedLong current) {
        return current.state() == ValueState.AVAILABLE;
    }
}
