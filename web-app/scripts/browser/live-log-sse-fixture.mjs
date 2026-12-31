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

import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';

const streams = new Set();
const paths = [];
const preview = 'http://127.0.0.1:' + (process.env.HERTZBEAT_SMOKE_PORT ?? '4289');

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, preview);
  if (request.method === 'GET' && pathname === '/health') {
    return response.end('ok');
  }
  const notification = pathname === '/api/alert/sse/subscribe' || pathname === '/api/manager/sse/subscribe';
  if (request.method === 'GET' && (notification || pathname === '/api/logs/sse/subscribe')) {
    response.writeHead(200, {
      'Access-Control-Allow-Origin': preview,
      'Access-Control-Allow-Credentials': 'true',
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache'
    });
    // Stay connected through shell navigation without mixing notifications with the log test controls.
    if (notification) {
      response.write(': connected\n\n');
      return;
    }
    streams.add(response);
    paths.push(request.url);
    response.on('close', () => streams.delete(response));
    response.write('retry: 250\n\n');
    return;
  }
  if (request.method === 'GET' && pathname === '/__control/state') {
    response.setHeader('Content-Type', 'application/json');
    return response.end(
      JSON.stringify({
        active: streams.size,
        closed: paths.length - streams.size,
        opened: paths.length,
        paths
      })
    );
  }
  if (request.method === 'POST' && pathname === '/__control/drop') {
    for (const stream of streams) stream.end();
    return response.writeHead(204).end();
  }
  if (request.method === 'POST' && pathname === '/__control/emit') {
    const event = await json(request).catch(() => null);
    if (!['LOG_EVENT', 'LOG_STREAM_GAP'].includes(event?.name) || event.data === undefined) {
      return response.writeHead(400).end();
    }
    const frame = 'event: ' + event.name + '\ndata: ' + JSON.stringify(event.data) + '\n\n';
    for (const stream of streams) stream.write(frame);
    return response.writeHead(204).end();
  }
  response.writeHead(404).end();
}).listen(Number(process.env.HERTZBEAT_SMOKE_SSE_PORT ?? '4290'), '127.0.0.1');
