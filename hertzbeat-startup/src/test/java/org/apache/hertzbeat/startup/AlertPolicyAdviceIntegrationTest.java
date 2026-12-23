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

package org.apache.hertzbeat.startup;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;

import org.apache.hertzbeat.alert.controller.AlertInhibitController;
import org.apache.hertzbeat.alert.controller.AlertInhibitControllerAdvice;
import org.apache.hertzbeat.alert.controller.AlertSilenceController;
import org.apache.hertzbeat.alert.controller.AlertSilenceControllerAdvice;
import org.apache.hertzbeat.alert.service.AlertInhibitNotFoundException;
import org.apache.hertzbeat.alert.service.AlertInhibitService;
import org.apache.hertzbeat.alert.service.AlertSilenceNotFoundException;
import org.apache.hertzbeat.alert.service.AlertSilenceService;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.util.ReflectionTestUtils;

/** A post-delete read must distinguish a removed policy from an unavailable server. */
class AlertPolicyAdviceIntegrationTest {

    @ParameterizedTest
    @ValueSource(strings = {"inhibit", "silence"})
    void missingPolicyRetainsItsContractWhenTheGlobalHandlerLoadsFirst(String policy) throws Exception {
        var inhibits = mock(AlertInhibitService.class);
        var silences = mock(AlertSilenceService.class);
        when(inhibits.get(7L)).thenThrow(new AlertInhibitNotFoundException());
        when(silences.get(7L)).thenThrow(new AlertSilenceNotFoundException());
        var inhibitController = new AlertInhibitController();
        var silenceController = new AlertSilenceController();
        ReflectionTestUtils.setField(inhibitController, "alertInhibitService", inhibits);
        ReflectionTestUtils.setField(silenceController, "alertSilenceService", silences);
        var mvc = standaloneSetup(inhibitController, silenceController)
                .setControllerAdvice(new GlobalExceptionHandler(), new AlertInhibitControllerAdvice(), new AlertSilenceControllerAdvice())
                .build();

        mvc.perform(get("/api/alert/" + policy + "/7")).andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value((int) CommonConstants.MONITOR_NOT_EXIST_CODE));
    }
}
