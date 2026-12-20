# Benchmark notes

Measured on Windows with Node.js 24.24.0. Each row has one warmup and five timed samples in a single Node process. Times include filesystem reads. Fixture creation, TypeScript compilation and process startup are excluded. Results vary with CPU and filesystem caching.

| Workload | Result | Median | Range |
| --- | --- | ---: | ---: |
| 500 generated TypeScript modules | 1,000 signals | 304 ms | 280–331 ms |
| npm CLI 11.6.2 lib directory, 110 files | 0 matching signals | 468 ms | 434–530 ms |

```sh
npm run bench
node scripts/bench.mjs /path/to/npm-11.6.2/package/lib
```

These are local scans. The generated fixture has one SDK import and one provider key reference per file. The npm example measures throughput only. Zero matches cannot establish that the package is free of network dependencies. Remote latency and precision on user projects were not measured.
