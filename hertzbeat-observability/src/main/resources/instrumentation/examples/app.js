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
const useExpress = false;
const http = require('node:http');
const tag = process.env.OTEL_SERVICE_NAME;
// The wizard excludes ~ from service names, so each slash can be recovered without adding a path segment.
const route = '/orders/' + tag.replaceAll('/', '~');
const order = (req, res) => {
  if (req.url !== route || req.method !== 'GET') {
    res.statusCode = 404;
    return res.end();
  }
  const parent = req.headers.traceparent;
  const match = typeof parent === 'string' && /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/.exec(parent);
  if (!match || /^0+$/.test(match[1]) || /^0+$/.test(match[2])) {
    res.statusCode = 500;
    return res.end();
  }
  res.end(tag + ' trace-id ' + match[1]);
};
let handler = order;
if (useExpress) {
  handler = require('express')();
  handler.get(route, order);
}
const server = http.createServer(handler);
server.listen(0, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + server.address().port + route;
  http.get(url, { agent: false }, response => {
    let body = '';
    response.on('data', chunk => { body += chunk; });
    response.on('end', () => {
      server.close();
      if (response.statusCode === 500) {
        console.error('Missing or invalid traceparent. Check the --require preload, OTEL_SDK_DISABLED and that OTEL_PROPAGATORS includes tracecontext.');
        process.exitCode = 1;
      } else if (response.statusCode !== 200 || !body.startsWith(tag + ' trace-id ')) {
        console.error('Order mismatch');
        process.exitCode = 1;
      } else {
        console.log('order ' + body);
      }
    });
  });
});
