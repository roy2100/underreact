# Mini Airtable performance runner

Automate local production measurements with Vite, Playwright and Chrome CDP. Keep the demo at 100 rows by default. Enable row scaling, mount timing and a batch update only in the benchmark build. Use the same components and signal graph at every size.

- Collect repeated page mounts, single edits, full batch writes and view changes at 100, 1000 and 5000 rows. Validate DOM output and focus outside timed sections.
- Separate synchronous wall time from Chrome style/layout counters and check post-GC counters after round trips. Save samples with machine metadata outside git.
- Keep runs sequential. Large DOMs and GC can skew timings. These are lab measurements, not field latency or a memory leak proof.

## Outcome

Run `pnpm run bench:airtable` for seven measured rounds after one warmup per size, or `RUNS=10 pnpm run bench:airtable 100 1000` for custom sampling. Use `TRACE=1 RUNS=2 pnpm run bench:airtable 100` for a separate Chrome DevTools trace. Files under `examples/mini-airtable/dist/results` are local and replaced on subsequent runs of the same kind.

The Vite production build uses benchmark mode for mount marks, row count and a batched price increment. Sync measures mount only or synthetic dispatch through synchronous DOM changes. CDP style and layout counters cover the navigation or action window through two animation frames. These metrics may overlap and exclude presentation latency. Memory counters are collected after forced GC with the table active.

On Apple M2 and Chrome 159, median edit sync times were 0.1, 0.5 and 1.4 ms. Edit layout grew to 32.8 ms at 5000 rows. Warm and final DOM node and listener counts matched for all sizes. Profile table layout before optimizing signal propagation.
