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

package org.apache.hertzbeat.ai.gateway.application;

import java.util.UUID;
import org.apache.hertzbeat.common.entity.dto.ModelProviderConfig;
import org.apache.hertzbeat.manager.model.ModelProfileProbe;
import org.springframework.stereotype.Component;

/** Reuses the existing bounded provider transport without persisting its transient configuration. */
@Component
public class SharedModelProfileProbe implements ModelProfileProbe {
    private final ProviderConnectionTestService tests;

    public SharedModelProfileProbe(ProviderConnectionTestService tests) {
        this.tests = tests;
    }

    @Override
    public Result test(String owner, ModelProviderConfig configuration) {
        var result = tests.test(owner,
                new ProviderConnectionTest.Request(UUID.randomUUID().toString(), configuration));
        return new Result(result.category().name(), result.elapsedMs());
    }
}
