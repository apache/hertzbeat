<?php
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
require __DIR__ . '/vendor/autoload.php';

$id = getenv('OTEL_SERVICE_NAME');
// The wizard excludes ~ from service names. Keep the whole name in one URL segment.
$path = '/orders/' . str_replace('/', '~', $id);
if (class_exists(Illuminate\Foundation\Application::class)) {
    putenv('APP_KEY=base64:' . base64_encode(random_bytes(32)));
    $app = Illuminate\Foundation\Application::configure(basePath: __DIR__)->create();
    $kernel = $app->make(Illuminate\Contracts\Http\Kernel::class);
    $app['router']->get($path, static function () use ($id) {
        return $id . ' trace-id ' . OpenTelemetry\API\Trace\Span::getCurrent()->getContext()->getTraceId();
    });
    $request = Illuminate\Http\Request::create('http://127.0.0.1' . $path);
    $response = $kernel->handle($request);
    $body = $response->getContent();
    $kernel->terminate($request, $response);
} else {
    $client = new GuzzleHttp\Client(['connect_timeout' => 5, 'timeout' => 10]);
    $request = new GuzzleHttp\Psr7\Request('GET', 'http://127.0.0.1:19520' . $path);
    $response = $client->sendRequest($request);
    $body = (string) $response->getBody();
}
if ($response->getStatusCode() !== 200 || !str_starts_with($body, $id . ' trace-id ')) {
    throw new RuntimeException('Invalid order response');
}
echo 'order ' . $body . PHP_EOL;
