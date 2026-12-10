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

package org.apache.hertzbeat.manager.inspection;

import java.nio.file.Path;
import org.apache.hertzbeat.manager.inspection.runtime.GraphonProcessDriver;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** One optional graph driver; configuration contains deployment paths, never workflow commands. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "hertzbeat.inspection.graph.enabled", havingValue = "true")
public class InspectionGraphConfiguration {
    @Bean(destroyMethod = "close")
    InspectionGraphExecutionService inspectionGraphExecutionService(InspectionWorkflowStore store, InspectionHostActions actions,
            @Value("${hertzbeat.inspection.graph.python}") Path python,
            @Value("${hertzbeat.inspection.graph.worker}") Path worker,
            @Value("${hertzbeat.inspection.graph.python-path}") String pythonPath) {
        return new InspectionGraphExecutionService(store,
                new GraphonProcessDriver(new GraphonProcessDriver.Configuration(python, worker, pythonPath)), actions);
    }
}
