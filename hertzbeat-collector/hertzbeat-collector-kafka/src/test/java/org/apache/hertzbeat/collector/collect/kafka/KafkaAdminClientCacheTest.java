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

package org.apache.hertzbeat.collector.collect.kafka;

import org.apache.hertzbeat.collector.collect.common.cache.CacheIdentifier;
import org.apache.hertzbeat.collector.collect.common.cache.GlobalConnectionCache;
import org.apache.hertzbeat.common.entity.job.protocol.KafkaProtocol;
import org.apache.kafka.clients.admin.AdminClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.Mockito;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.ArrayList;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

@ExtendWith(MockitoExtension.class)
class KafkaAdminClientCacheTest {

    private final KafkaProtocol protocol = KafkaProtocol.builder()
            .host("synthetic-" + UUID.randomUUID()).port("9092").build();
    private final ExecutorService callers = Executors.newVirtualThreadPerTaskExecutor();

    @Mock
    private Supplier<AdminClient> clientFactory;

    @Mock
    private AdminClient adminClient;

    @AfterEach
    void tearDown() {
        // Do not wait indefinitely for a caller blocked on a leaked lock.
        callers.shutdownNow();
        CacheIdentifier key = CacheIdentifier.builder().ip(protocol.getHost()).port(protocol.getPort()).build();
        GlobalConnectionCache.getInstance().removeCache(key);
    }

    @Test
    void concurrentCollectorsReuseOneAdminClient() throws Exception {
        Mockito.when(clientFactory.get()).thenReturn(adminClient);
        int workers = 8;
        CyclicBarrier start = new CyclicBarrier(workers);
        var calls = new ArrayList<Future<AdminClient>>();
        for (int i = 0; i < workers; i++) {
            KafkaCollectImpl collector = newCollector();
            calls.add(callers.submit(() -> {
                start.await(5, TimeUnit.SECONDS);
                return collector.getAdminClient(protocol);
            }));
        }
        for (var call : calls) {
            assertSame(adminClient, call.get(10, TimeUnit.SECONDS));
        }
        Mockito.verify(clientFactory).get();
        Mockito.verify(adminClient, Mockito.never()).close();
    }

    @Test
    void anotherThreadCanRetryAfterAdminClientCreationFails() throws Exception {
        var failure = new IllegalStateException();
        Mockito.when(clientFactory.get()).thenThrow(failure).thenReturn(adminClient);
        KafkaCollectImpl collector = newCollector();
        Callable<AdminClient> getClient = () -> collector.getAdminClient(protocol);
        var first = callers.submit(getClient);
        assertSame(failure, assertThrows(ExecutionException.class, () -> first.get(5, TimeUnit.SECONDS)).getCause());

        // A same-thread retry could reenter a lock left held by the failed call.
        AdminClient retried = callers.submit(getClient).get(5, TimeUnit.SECONDS);
        assertSame(adminClient, retried);
        assertSame(retried, callers.submit(getClient).get(5, TimeUnit.SECONDS));
        Mockito.verify(clientFactory, Mockito.times(2)).get();
    }

    private KafkaCollectImpl newCollector() {
        return new KafkaCollectImpl() {
            @Override
            AdminClient createAdminClient(KafkaProtocol protocol) {
                return clientFactory.get();
            }
        };
    }
}
