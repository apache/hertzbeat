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

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.apache.hertzbeat.manager.service.entity.ObservedServiceCatalog;
import org.apache.hertzbeat.manager.service.entity.ServiceAssignmentService;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;

class ServiceAssignmentControllerTest {
    @Test
    void staleAssignmentReturnsConflictWithGlobalAdvice() throws Exception {
        var service = mock(ServiceAssignmentService.class);
        when(service.change(any())).thenThrow(new ResponseStatusException(HttpStatus.CONFLICT, "Service assignment changed"));
        var controller = new ServiceAssignmentController(service, mock(ObservedServiceCatalog.class));
        var mvc = MockMvcBuilders.standaloneSetup(controller).setControllerAdvice(new GlobalExceptionHandler()).build();

        mvc.perform(put("/api/entities/services/observations/assignment")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"start":10,"end":20,"serviceName":"cart","mode":"detached","revision":0}
                                """))
                .andExpect(status().isConflict());
    }
}
