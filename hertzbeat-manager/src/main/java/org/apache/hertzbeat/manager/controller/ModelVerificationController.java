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

import com.usthe.sureness.util.SurenessContextHolder;
import java.util.List;
import org.apache.hertzbeat.common.entity.dto.Message;
import org.apache.hertzbeat.manager.model.ModelVerificationService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Administrator-owned version-specific connection receipts. */
@RestController
@RequestMapping("/api/models/verifications")
public class ModelVerificationController {
    private final ModelVerificationService verifications;

    public ModelVerificationController(ModelVerificationService verifications) {
        this.verifications = verifications;
    }

    @GetMapping
    public Message<List<ModelVerificationService.Receipt>> list() {
        ModelProfileController.requireAdmin();
        return Message.success(verifications.list());
    }

    @PostMapping("/{revision}")
    public Message<ModelVerificationService.Receipt> test(@PathVariable String revision) {
        ModelProfileController.requireAdmin();
        String owner = String.valueOf(SurenessContextHolder.getBindSubject().getPrincipal());
        return Message.success(verifications.test(owner, revision));
    }
}
