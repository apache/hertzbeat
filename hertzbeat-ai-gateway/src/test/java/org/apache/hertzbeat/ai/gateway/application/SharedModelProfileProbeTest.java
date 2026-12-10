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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.apache.hertzbeat.common.entity.dto.ModelProviderConfig;
import org.junit.jupiter.api.Test;

class SharedModelProfileProbeTest {
    @Test
    void delegatesToTheBoundedConnectionTestAndReturnsOnlySafeMetadata() {
        var tests = mock(ProviderConnectionTestService.class);
        var configuration = new ModelProviderConfig("provider", "openai-compatible", "custom",
                "https://example.test/v1", "synthetic-model", "synthetic-secret", null, "chat-completions");
        when(tests.test(eq("administrator"), any())).thenReturn(new ProviderConnectionTest.Result(
                "chat-completions", "synthetic-model", 12, ProviderConnectionTest.Category.OK, 200));

        var result = new SharedModelProfileProbe(tests).test("administrator", configuration);

        assertEquals("OK", result.status());
        assertEquals(12, result.elapsedMs());
        verify(tests).test(eq("administrator"), any());
    }
}
