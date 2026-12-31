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

package org.apache.hertzbeat.observability.instrumentation.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationCollectorReadinessStore;
import org.apache.hertzbeat.observability.instrumentation.store.InstrumentationSignalDetectionStore;
import org.apache.hertzbeat.observability.instrumentation.store.UnknownInstrumentationCollectorReadinessStore;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationCatalogV2Service;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationDetectionV2Service;
import org.apache.hertzbeat.observability.instrumentation.v2.service.InstrumentationIntakeProfileV2Service;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class InstrumentationDetectionServiceWiringTest {

    private final ApplicationContextRunner contextRunner = new ApplicationContextRunner()
            .withBean(InstrumentationCatalogV2Service.class,
                    () -> new InstrumentationCatalogV2Service(new InstrumentationCatalogService()))
            .withBean(InstrumentationIntakeProfileV2Service.class,
                    () -> new InstrumentationIntakeProfileV2Service(java.util.List::of))
            .withBean(InstrumentationSignalDetectionStore.class,
                    () -> mock(InstrumentationSignalDetectionStore.class))
            .withBean(InstrumentationCollectorReadinessStore.class,
                    UnknownInstrumentationCollectorReadinessStore::new)
            .withBean(InstrumentationDetectionV2Service.class);

    @Test
    void injectsProductionConstructorWithTheDetectionStore() {
        contextRunner.run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context).hasSingleBean(InstrumentationDetectionV2Service.class);
        });
    }
}
