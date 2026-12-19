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
using System.Diagnostics;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;

var marker = Environment.GetEnvironmentVariable("OTEL_SERVICE_NAME") ?? "hb-order";
var app = WebApplication.CreateBuilder(args).Build();
// The wizard excludes ~ from service names. Keep the whole name in one URL segment.
var path = "/orders/" + marker.Replace('/', '~');
app.MapGet(path, (HttpRequest request, ILogger<Program> logger) => {
    if (request.Path.Value != path) return Results.NotFound();
    logger.LogWarning("Shipped {Order}", marker);
    return Results.Text(Activity.Current?.TraceId.ToString() ?? "");
});
app.Urls.Add("http://127.0.0.1:0");
await app.StartAsync();
var server = app.Services.GetRequiredService<IServer>();
var url = server.Features.Get<IServerAddressesFeature>()!.Addresses.Single();
using var client = new HttpClient();
var traceId = await client.GetStringAsync(url + path);
Console.WriteLine($"order {marker} trace-id {traceId}");
await Task.Delay(TimeSpan.FromSeconds(7));
await app.StopAsync();
