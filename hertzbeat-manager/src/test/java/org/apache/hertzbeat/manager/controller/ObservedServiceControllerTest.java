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
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.apache.hertzbeat.manager.service.entity.ObservedServiceCatalog;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.http.HttpStatus;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;

class ObservedServiceControllerTest {
    @Test
    void forwardsTheExplicitLogicalSelectionToTheCatalog() {
        var catalog = mock(ObservedServiceCatalog.class);
        var controller = new ObservedServiceController(catalog);

        controller.list(1_000, 61_000, null, null, "stage", "checkout", "shop",
                "name", "asc", 0, 10, null, "logical");

        verify(catalog).list(1_000, 61_000, null, "stage", "checkout", "shop",
                "name", "asc", 0, 10, null, null, "logical");
    }

    @ParameterizedTest
    @EnumSource(value = HttpStatus.class, names = {"BAD_REQUEST", "CONFLICT", "SERVICE_UNAVAILABLE"})
    void preservesCatalogStatusBeforeTheGlobalFallback(HttpStatus expected) throws Exception {
        var catalog = mock(ObservedServiceCatalog.class);
        String reason = expected == HttpStatus.SERVICE_UNAVAILABLE ? null : "Invalid service observation scope";
        when(catalog.mapProfiles(1000L, 61000L, null, true))
                .thenThrow(new ResponseStatusException(expected, reason,
                        new IllegalStateException("internal failure detail")));
        var mvc = MockMvcBuilders.standaloneSetup(new ObservedServiceController(catalog))
                .setControllerAdvice(new GlobalExceptionHandler()).build();

        mvc.perform(get("/api/entities/services/observations/map?start=1000&end=61000"))
                .andExpect(status().is(expected.value()))
                .andExpect(jsonPath("$.code").value((int) FAIL_CODE))
                .andExpect(jsonPath("$.msg").value(reason == null ? "Service observations unavailable" : reason))
                .andExpect(jsonPath("$.data").doesNotExist());
    }
}
