/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.apache.hertzbeat.manager.pojo.dto.EntityManagementPatch;
import org.apache.hertzbeat.manager.service.ObserveEntityService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

@ExtendWith(MockitoExtension.class)
class EntityManagementControllerTest {

    @Mock
    private ObserveEntityService observeEntityService;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        EntityController controller = new EntityController();
        ReflectionTestUtils.setField(controller, "observeEntityService", observeEntityService);
        mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
    }

    @Test
    void rejectsReadOnlyDataBeforeCallingTheService() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.put("/api/entities/7/management")
                        .contentType("application/json")
                        .content("{\"owner\":\"changed\",\"monitorBinds\":[]}"))
                .andExpect(status().isBadRequest());
        org.mockito.Mockito.verifyNoInteractions(observeEntityService);
    }

    @Test
    void managementPutAppliesTheEntityScopedPatchWithoutReadOnlyChildCollections() throws Exception {
        mockMvc.perform(MockMvcRequestBuilders.put("/api/entities/7/management")
                        .contentType("application/json")
                        .content("""
                                {"displayName":"Checkout API","description":null}
                                """))
                .andExpect(status().isOk());

        ArgumentCaptor<EntityManagementPatch> patch = ArgumentCaptor.forClass(EntityManagementPatch.class);
        verify(observeEntityService).modifyEntityManagement(eq(7L), patch.capture());
        assertEquals(java.util.Set.of("displayName", "description"), patch.getValue().fields());
    }
}
