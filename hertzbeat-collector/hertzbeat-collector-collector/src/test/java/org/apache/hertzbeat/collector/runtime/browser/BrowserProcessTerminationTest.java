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

package org.apache.hertzbeat.collector.runtime.browser;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BrowserProcessTerminationTest {
    @TempDir Path directory;

    @Test
    void oneShotCleanupRetriesAnObservedChildAfterItsParentExits() throws Exception {
        var process = mock(Process.class);
        var child = mock(ProcessHandle.class);
        var observed = new AtomicBoolean();
        var canExit = new AtomicBoolean();
        var stopped = new CountDownLatch(1);
        when(process.descendants()).thenAnswer(ignored -> observed.getAndSet(true)
                ? Stream.empty() : Stream.of(child));
        when(child.isAlive()).thenAnswer(ignored -> stopped.getCount() > 0);
        when(child.destroyForcibly()).thenAnswer(ignored -> {
            if (canExit.get()) stopped.countDown();
            return true;
        });
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        var worker = directory.resolve("probe.mjs");
        Files.writeString(worker, "console.log(JSON.stringify({status:'READY'}));");
        properties.setWorker(worker);
        var runner = new BrowserRuntimeRunner(properties);
        try {
            assertFalse(runner.stopWorker(process));
            assertEquals("RUNTIME_CLEANUP_UNCONFIRMED", runner.probe().reasonCode());
        } finally {
            canExit.set(true);
        }
        assertTrue(stopped.await(8, TimeUnit.SECONDS));
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        BrowserRuntimeRunner.RuntimeProbe next = runner.probe();
        while (!next.ready() && System.nanoTime() < deadline) {
            Thread.sleep(10);
            next = runner.probe();
        }
        assertTrue(next.ready(), next.reasonCode());
    }

    @Test
    void reapsNonCooperativeWorkerWithinTheFixedBudget() throws Exception {
        var file = directory.resolve("ignored.mjs");
        Files.writeString(file, """
                import {writeFileSync} from 'node:fs';
                process.on('SIGTERM',()=>{});setInterval(()=>{},1000);
                writeFileSync(new URL('./ignored-ready',import.meta.url),'ready');
                """);
        var child = new ProcessBuilder("node", file.toString()).start();
        try {
            long readyBy = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
            while (!Files.exists(directory.resolve("ignored-ready")) && System.nanoTime() < readyBy) Thread.sleep(10);
            assertTrue(Files.exists(directory.resolve("ignored-ready")));
            long started = System.nanoTime();
            assertTrue(BrowserRuntimeRunner.terminateTree(child));
            long elapsed = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
            assertTrue(elapsed >= 2900 && elapsed < 4500);
            assertFalse(child.isAlive());
        } finally {
            if (child.isAlive()) {
                child.destroyForcibly();
                child.waitFor(2, TimeUnit.SECONDS);
            }
        }
    }

    @Test
    void anInterruptDuringGraceDoesNotKillEvidenceCaptureBeforeItsExistingDeadline() throws Exception {
        var file = directory.resolve("worker.mjs");
        Files.writeString(file, """
                import {writeFileSync} from 'node:fs';
                const timer=setInterval(()=>{},1000);
                process.on('SIGTERM',()=>setTimeout(()=>{writeFileSync(new URL('./captured',import.meta.url),'done');process.stdout.write('captured');clearInterval(timer);},500));
                writeFileSync(new URL('./ready',import.meta.url),'ready');
                """);
        var child = new ProcessBuilder("node", file.toString()).start();
        var interrupts = Executors.newSingleThreadScheduledExecutor();
        try {
            long readyBy = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
            while (!Files.exists(directory.resolve("ready")) && System.nanoTime() < readyBy) Thread.sleep(10);
            assertTrue(Files.exists(directory.resolve("ready")));
            Thread caller = Thread.currentThread();
            interrupts.schedule(caller::interrupt, 80, TimeUnit.MILLISECONDS);
            boolean cleaned = BrowserRuntimeRunner.terminateTree(child);
            boolean restored = Thread.interrupted();
            assertTrue(restored, "resource cleanup must preserve the caller's cancellation flag");
            assertTrue(cleaned);
            assertTrue(Files.exists(directory.resolve("captured")));
            assertTrue(new String(child.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8).contains("captured"));
        } finally {
            interrupts.shutdownNow();
            Thread.interrupted();
            if (child.isAlive()) {
                child.destroyForcibly();
                child.waitFor(2, TimeUnit.SECONDS);
            }
        }
    }
}
