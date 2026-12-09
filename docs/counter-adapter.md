# Machine counters: the adapter boundary

Stage 7 asks for machine counter reads where the plant has them. The plant has not said how its
counters surface, so this build ships the boundary and no protocol implementation. That is
deliberate: a counter reader written against a guessed protocol would produce numbers nobody can
trace, which is worse than no number at all.

## What exists today

- `src/utils/counter-source.ts` defines `CounterSource` and `CounterReading`, the shape a source has
  to satisfy, and `normalizeCounts`, which checks a batch of readings against the line's stations.
- `COUNTER_SOURCES` is empty. The screens show the documented routes instead of a button that does
  nothing.
- `COUNTER_ROUTES` lists the three routes worth asking the plant about, with what each needs.

## The three routes, and what each needs from the plant

| Route | What it needs |
| --- | --- |
| A file the counter software writes (`file-drop`) | Where the file lands (folder, SFTP, email attachment), how often, and the column layout: station, count, timestamp. |
| An HTTP endpoint on the plant network (`http`) | The URL, the auth method (token, basic, mTLS), the JSON shape, and whether it is reachable from the app's host or only from inside the plant. |
| OPC-UA or MQTT from the PLC or a gateway (`opcua-mqtt`) | The gateway host and port, the tag name per station, who owns the gateway, and whether it can be reached from outside the plant network. |

## What a source has to do

1. Implement `CounterSource`: `id`, `name`, `requirement` (one sentence for the settings screen),
   and `read(since)` returning `CounterReading[]`.
2. Return only readings that pass `normalizeCounts`; a batch with any bad reading is rejected whole.
3. Never invent a count. A station the source does not cover returns nothing, and the shift keeps
   the dash it had.
4. Map the source's station identifier to the line's station code explicitly, and report an unknown
   identifier rather than guessing which station it meant.

## What it feeds

A reading becomes the made figure of its shift, the same field a supervisor types on the cost of
loss screen. Where a typed figure and a counter disagree, the app keeps both and shows the
difference; it does not silently overwrite a person's count.

## What is not built

No scheduler, no credentials store, no polling loop, no conflict rule beyond "show both". Those
follow once the route is known.
