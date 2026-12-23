# Collect logs with source timestamps and record IDs

Use these profiles with a standalone HertzBeat OpenTelemetry runtime. Pair
`export.yaml` with one receiver per process. The exporter sends OTLP/HTTP
to the selected HertzBeat workspace. The local state directory holds receiver
offsets and the persistent export queue. Give each instance its own directory
and reuse it across restarts.

The queue holds up to 256 export requests. When it fills, both file receivers
retry rejected batches without a time limit, slowing file reads until space
is available. Keep source files and rotations until the backlog drains.
A shutdown can interrupt a batch before it enters the persistent queue.
Permanent export errors can still cause data loss.

## JSON application logs

Set `HERTZBEAT_OTLP_HTTP_ENDPOINT` to the base URL ending in `/api/otlp` and
supply its workspace ingest token in `HERTZBEAT_OTLP_TOKEN`. From this directory
run the following commands with paths belonging to the selected source.

```sh
export HERTZBEAT_LOG_STATE=/var/lib/otel/payments-offsets
export HERTZBEAT_LOG_SERVICE=payments
export HERTZBEAT_LOG_GLOB='/var/log/payments/*.ndjson*'
install -d -m 700 "$HERTZBEAT_LOG_STATE"
hertzbeat-otel-runtime --config=export.yaml --config=json-file.yaml
```

The receiver starts at the beginning of matched files on first use. Select
only uncompressed event files, including retained rotations. Each line contains
one JSON object with an RFC 3339 `timestamp` and a globally unique string
`event_id`. Set `HERTZBEAT_TIME_FIELD` and `HERTZBEAT_ID_FIELD` to select
other top-level keys. The entire object remains available as the log body.
The profile accepts IDs of 1–128 characters. Start with an ASCII letter or digit
and use only ASCII letters, digits, dots, underscores, colons and hyphens.
For missing or invalid IDs, the profile omits the source ID. A missing or
invalid timestamp uses observation time.

For a retained CloudTrail delivery, prepare one complete event per line from
the original `Records` array, then publish the completed file to the watched
directory. Give each partition a unique name and keep partially written files
outside the include glob. For example, `gzip -dc "$delivery" | jq -c '.Records[]'`
writes the event lines to standard output. Set `HERTZBEAT_ID_FIELD=eventID`
and `HERTZBEAT_TIME_FIELD=eventTime`. This procedure reads a local archive. A live AWS subscription requires a
separately configured delivery.

## Docker json-file records

Use `--config=export.yaml --config=docker-json-file.yaml` with the same export
settings. Set `HERTZBEAT_CONTAINER_ID` to the full container ID and
`HERTZBEAT_CONTAINER_LOG_DIR` to a read-only source directory containing that
container's `<id>-json.log` and its uncompressed, numbered rotations. Preserve
the filenames and bytes in a retained copy. Docker documents exclusive daemon
access to its log files. Use an approved read-only copy for external readers.
[Docker JSON file logging driver](https://docs.docker.com/engine/logging/drivers/json-file/)

Each driver record retains its RFC 3339 timestamp, stream and text. The UID
combines the container ID, stream, raw driver timestamp and starting byte offset
in the file. Renaming a rotation preserves the offset. Repacking individual
lines can change it. Within a container, distinct driver records must differ
in stream, timestamp or offset for their derived UIDs to differ.

## Rotation and redelivery

Both profiles reread a file from the beginning when its fingerprint matches
and its size falls below the saved offset. Previously seen prefix records can
be delivered again. Truncation and regrowth between polls, or removal of an
unread rotation, can lose data.

A repeated delivery can produce another stored row with the same UID. For a
new observation of the same source record, the investigation view may report
ambiguous data. Use the source ID, event time and observation time to compare
the matching rows in Logs.
