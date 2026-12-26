# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.

"""Check the generated order examples locally, including the Node.js loopback request."""

import os
import subprocess
import unittest

from workload import GUIDES, business_sources


class OrderPathTest(unittest.TestCase):
    def test_examples_and_warehouse_keep_the_service_in_one_segment(self):
        # A slash can introduce a dot segment. Tilde is URL-safe and excluded by the service name grammar.
        for name, framework, entry, path in (
            ("app.js", "express", "warehouse.cjs", "'/orders/' + tag.replaceAll('/', '~')"),
            ("Checkout.java", "spring", "checkout.jar", '''"/orders/" + tag.replace('/', '~')'''),
            ("Program.cs", "dotnet", "out/Application.dll", '''"/orders/" + marker.Replace('/', '~')'''),
            ("application.php", "laravel", "warehouse.php", "'/orders/' . str_replace('/', '~', $id)"),
        ):
            with self.subTest(name=name):
                source = (GUIDES / name).read_text()
                self.assertIn(path, source)
                files, _ = business_sources(framework, entry)
                self.assertIn(path.replace("/orders/", "/warehouse/orders/"), "\n".join(files.values()))

    def test_node_client_and_handler_preserve_the_original_order(self):
        # Run the example up to the handler, with no listener or HTTP client.
        handler, separator, _ = (GUIDES / "app.js").read_text().partition("let handler = order;")
        self.assertTrue(separator)
        probe = handler + """
const url = new URL(route, 'http://example.invalid').pathname;
order({url, method: 'GET', headers: {traceparent: '00-0123456789abcdef0123456789abcdef-0123456789abcdef-01'}},
      {end: body => console.log(url, body)});
"""
        for service, segment in (("hb-demo", "hb-demo"), ("shop/../orders", "shop~..~orders"), ("shop//.", "shop~~.")):
            with self.subTest(service=service):
                result = subprocess.check_output(
                    ["node", "-e", probe], text=True, timeout=5,
                    env={"PATH": os.environ["PATH"], "OTEL_SERVICE_NAME": service},
                )
                self.assertEqual(result, f"/orders/{segment} {service} trace-id 0123456789abcdef0123456789abcdef\n")

    def test_node_rejects_invalid_trace_context_without_fabricating_an_order(self):
        handler, separator, _ = (GUIDES / "app.js").read_text().partition("let handler = order;")
        self.assertTrue(separator)
        probe = handler + """
for (const traceparent of [undefined, [], 'broken', '00-test-01-01',
  '00-' + '0'.repeat(32) + '-0123456789abcdef-01',
  '00-0123456789abcdef0123456789abcdef-0000000000000000-01']) {
  order({url: route, method: 'GET', headers: {traceparent}},
        {end() { console.log(this.statusCode); }});
}
"""
        self.assertEqual(subprocess.check_output(
            ["node", "-e", probe], text=True, timeout=5,
            env={"PATH": os.environ["PATH"], "OTEL_SERVICE_NAME": "shop"},
        ), "500\n" * 6)

    def test_node_missing_preload_explains_propagation_and_closes_the_server(self):
        result = subprocess.run(
            ["node", str(GUIDES / "app.js")], text=True, timeout=5, capture_output=True,
            env={"PATH": os.environ["PATH"], "OTEL_SERVICE_NAME": "shop", "OTEL_PROPAGATORS": "none"},
        )
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stdout, "")
        self.assertIn("tracecontext", result.stderr)
        self.assertIn("OTEL_PROPAGATORS", result.stderr)
        self.assertIn("--require", result.stderr)
        self.assertNotIn("TypeError", result.stderr)

    def test_php_peer_recovers_the_original_service_for_the_client_check(self):
        router = (GUIDES / "router.php").read_text()
        self.assertIn("str_replace('~', '/', $match[1])", router)
        self.assertIn("str_starts_with($body, $id . ' trace-id ')", (GUIDES / "application.php").read_text())
