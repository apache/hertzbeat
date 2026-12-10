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

import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.variable.SharedVariableStore;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Public shared resources are managed under the same administrator boundary as model profiles. */
@RestController
@RequestMapping("/api/shared-variables")
public class SharedVariableController {
    private final SharedVariableStore store;

    public SharedVariableController(SharedVariableStore store) { this.store = store; }

    @GetMapping
    public Message<List<SharedVariableStore.View>> list() {
        AdminResourceAccess.requireAdmin("SHARED_VARIABLE_ADMIN_REQUIRED");
        return Message.success(store.list());
    }

    @PostMapping
    public Message<SharedVariableStore.View> create(@RequestBody SharedVariableStore.Write write) {
        AdminResourceAccess.requireAdmin("SHARED_VARIABLE_ADMIN_REQUIRED");
        return Message.success(store.save(null, write));
    }

    @PostMapping("/{id}/revisions")
    public Message<SharedVariableStore.View> revise(@PathVariable String id, @RequestBody SharedVariableStore.Write write) {
        AdminResourceAccess.requireAdmin("SHARED_VARIABLE_ADMIN_REQUIRED");
        return Message.success(store.save(id, write));
    }
}
