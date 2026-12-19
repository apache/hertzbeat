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

package org.apache.hertzbeat.observability.ingestion.normalization;

import io.opentelemetry.proto.common.v1.AnyValue;
import io.opentelemetry.proto.common.v1.KeyValue;
import io.opentelemetry.proto.trace.v1.ResourceSpans;
import io.opentelemetry.proto.trace.v1.ScopeSpans;
import io.opentelemetry.proto.trace.v1.Span;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;

/** Fingerprints one reported span with its resource and scope, independently of batching and OTLP map order. */
final class IntegrationOverrideFingerprint {

    private final MessageDigest digest;
    private final byte[] contextHash;

    IntegrationOverrideFingerprint(ResourceSpans batch, ScopeSpans scope) {
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException missing) {
            throw new IllegalStateException(missing);
        }
        var metadata = scope.toBuilder().clearSpans();
        if (scope.hasScope()) {
            var instrumentation = scope.getScope();
            metadata.setScope(instrumentation.toBuilder().clearAttributes().addAllAttributes(attributes(instrumentation.getAttributesList())));
        }
        var context = batch.toBuilder().clearScopeSpans().addScopeSpans(metadata);
        if (batch.hasResource()) {
            var resource = batch.getResource();
            var reported = resource.getAttributesList().stream().filter(attr -> !OtlpNormalization.reserved(attr)).toList();
            context.setResource(resource.toBuilder().clearAttributes().addAllAttributes(attributes(reported)));
        }
        contextHash = digest.digest(context.build().toByteArray());
    }

    String of(Span reported) {
        var span = reported.toBuilder().clearAttributes().addAllAttributes(attributes(reported.getAttributesList()));
        for (var event : span.getEventsBuilderList()) {
            var attrs = attributes(event.getAttributesList());
            event.clearAttributes().addAllAttributes(attrs);
        }
        for (var link : span.getLinksBuilderList()) {
            var attrs = attributes(link.getAttributesList());
            link.clearAttributes().addAllAttributes(attrs);
        }
        digest.update(contextHash);
        return HexFormat.of().formatHex(digest.digest(span.build().toByteArray()));
    }

    private static List<KeyValue> attributes(List<KeyValue> attrs) {
        return attrs.stream().sorted(Comparator.comparing(KeyValue::getKey)).map(attr -> {
            var raw = attr.getValue();
            var ordered = orderMaps(raw);
            return ordered == raw ? attr : attr.toBuilder().setValue(ordered).build();
        }).toList();
    }

    private static AnyValue orderMaps(AnyValue value) {
        if (value.hasKvlistValue()) {
            var map = value.getKvlistValue();
            return value.toBuilder().setKvlistValue(map.toBuilder().clearValues().addAllValues(attributes(map.getValuesList()))).build();
        }
        if (value.hasArrayValue()) {
            var array = value.getArrayValue();
            return value.toBuilder().setArrayValue(array.toBuilder().clearValues().addAllValues(
                    array.getValuesList().stream().map(IntegrationOverrideFingerprint::orderMaps).toList())).build();
        }
        return value;
    }
}
