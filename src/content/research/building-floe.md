---
title: "Building Floe: A 70.0k-LOC Object-Storage-Native Hybrid Search Engine in Rust"
author: "Richard Liu"
date: "2026-12-07"
summary: "How we built a vector, BM25, and metadata-filtered search engine from scratch in Rust that coordinates only through S3/R2 conditional writes, with no consensus layer. Covers results and failures on SIFT-1M, GIST-960d, BEIR FiQA, and live AWS S3 and Cloudflare R2 workloads, how v0.8 brought Hot RAM latency to 0.50 to 0.70 ms and cut read amplification 21.2×, and the gaps that remain before it could be a planetary-scale multi-tenant cloud search service."
repo: "https://github.com/richardyliu/FloeDB"
sections:
  - id: "economic-paradox"
    label: "Economic Paradox"
  - id: "architecture"
    label: "Architecture"
  - id: "wal-durability"
    label: "WAL & CAS"
  - id: "binary-layouts"
    label: "Binary Layouts"
  - id: "elastic-cache"
    label: "3-Tier Cache"
  - id: "rabitq-simd"
    label: "RaBitQ & SIMD"
  - id: "spfresh-gc"
    label: "SPFresh & GC"
  - id: "bm25-hybrid"
    label: "BM25 & Hybrid"
  - id: "benchmarks"
    label: "v0.8 & Baselines"
  - id: "http-mcp"
    label: "REST & MCP"
  - id: "critique"
    label: "Production Gaps"
  - id: "reproduce"
    label: "Reproduce"
---

<h2 id="economic-paradox">1. The economics of multi-tenant AI search</h2>

Multi-tenant AI search workloads (coding-agent workspaces, RAG SaaS apps, personal knowledge bases, support ticket archives) follow a steep power law. You might host 500,000 namespaces totaling a billion vectors, yet fewer than 1% of those namespaces receive a single query in any given minute.

RAM-resident graph vector databases (HNSW) get expensive on this workload for two related reasons:

1. You pay DRAM prices for idle data. Holding 1 billion 768-dimensional FP32 vectors plus `M=16..32` HNSW adjacency lists (`~1.5×` raw vector size) takes 4,291.5 GiB of RAM. At `$7.50/GB-mo` (roughly AWS `r7i` memory-optimized pricing), that is `$32,186.51/month` just to keep idle graphs in DRAM, before HA replicas, cross-AZ traffic, or query compute.
2. HNSW does not fit object storage. You cannot page an HNSW graph off AWS S3 or Cloudflare R2 on demand, because greedy beam search makes 20 to 50 sequential, data-dependent pointer hops. A hop costs 80 nanoseconds in DRAM. Over S3 at 40 ms per RTT, 30 sequential hops stall for 1.2 seconds before returning a single neighbor.

Meanwhile, cloud object storage now offers two primitives that make distributed consensus middleware (Raft, Paxos, ZooKeeper, etcd, Kafka) unnecessary for single-tenant-per-namespace engines:

- Strong read-after-write consistency on GET/LIST.
- Conditional atomic compare-and-swap (CAS) PUTs (`If-None-Match: *` and `If-Match: <etag>`).

Floe (`floe`) is a from-scratch Rust search engine built directly on those two primitives: 70,033 lines of code (`61,032` src + `9,001` integration tests across 12 crates, 80 `.rs` files), developed from `v0.1-wal` through `v0.8`. `Cargo.lock` contains no Raft, no Kafka, and no wrapped search engine (`hnsw`, `usearch`, `tantivy`, `lancedb`, `faiss`, `qdrant`, and `sqlite-vec` are all absent). Cold namespaces sit in S3, Cloudflare R2, MinIO, or local disk for pennies per gigabyte. Active namespaces load on demand through a 3-tier elastic cache (parsed 64B-aligned Tier-1 RAM LRU → `256 KiB` NVMe chunk cache → bounded hedged object storage), using strictly bounded HTTP `Range` reads.

### The short version, for non-database engineers

Most AI search databases keep every customer's data loaded in expensive server memory (RAM) 24/7, even though 99% of workspaces, codebases, or knowledge bases sit idle at any given second.

Floe stores all data in ordinary cloud storage buckets (AWS S3 or Cloudflare R2, at pennies per gigabyte) and needs no cluster-coordination software. When someone searches, Floe downloads only the 1.7% to 3.5% of the file it needs, using hedged reads to cut cloud latency spikes. It caches that slice on local SSD and in pre-parsed memory so follow-up searches take `0.28–0.70 ms`, and lets it cool back down when the user leaves.

It also combines semantic vector search, exact keyword search (BM25), highly selective metadata filtering, weighted hybrid fusion, and instant zero-copy branches (like `git branch` for a search index), all written from scratch in Rust.

Headline `v0.8` results, measured on an Apple M4 Max (`14` cores, `36 GiB` RAM) against live AWS S3 (`us-east-2`), live Cloudflare R2 (`auto`), and local suites with a simulated `40 ms` cloud round trip (raw data in [`paper/data/`](https://github.com/richardyliu/FloeDB/tree/main/paper/data/) and [`docs/bench_data/`](https://github.com/richardyliu/FloeDB/tree/main/docs/bench_data/)):

| In plain English | Measured `v0.8` result | Technical detail and raw data |
| :--- | :--- | :--- |
| Sub-millisecond search on real SIFT-1M and GIST-960d | SIFT-1M (`1M × 128d`): `0.9604` R@10 at `0.50 ms` Hot RAM (`1,969 QPS`, `27.9 s` build, `1.67%` postings) · GIST-960d (`200k × 960d`): `0.9800` R@10 at `0.70 ms` Hot RAM (`15.7 s` build, `3.2×` faster than `hnswlib`) | Parsed Tier-1 RAM (`Arc<ParsedClusterBlock>`) + subsampled GEMM K-Means + v2.1 FP16 centroids ([`sift1m_multirepeat.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/sift1m_multirepeat.json), [`highdim_gist.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/highdim_gist.json), [`baselines_gist.csv`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/baselines_gist.csv)) |
| Runs on live AWS S3 and Cloudflare R2 | AWS S3 (`us-east-2`): `48.0 ops/s` pipelined CAS, `0.28–0.42 ms` Hot(E), `2.99–5.93 ms` Warm(E), `5.41%` SPFresh WA · R2 (`auto`): `17.2 ops/s` CAS, `0.31–0.47 ms` Hot(E), `2.98–5.05 ms` Warm(E), `5.41%` WA | Live WAN 500k SIFT-1M (`K=2048`), `0` lost writes, `0` immutability violations ([`real_cloud_s3.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/real_cloud_s3.json), [`real_cloud_r2.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/real_cloud_r2.json)) |
| Cuts cloud tail latency and doubles WAL throughput | Bounded hedged range reads: `-27.3%` Cold p99 (`956.1 → 695.2 ms` at `5.55%` extra GETs) · Pipelined 1-RTT WAL: `1.95×` throughput (`22.49 → 43.91 ops/s` at 40 ms RTT, `0` conflicts) | Strictly immutable-key hedging (`<= 10%` cap) + speculative `tokio::join!` WAL pipelining ([`v08_hedge_bench.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/v08_hedge_bench.json), [`v08_wal_bench.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/v08_wal_bench.json)) |
| 21.2× lower compaction reads, 5.4% to 6.5% WA | Incremental SPFresh reads only `4.66%–4.77%` of prior `.pst` files (21.2× reduction) and writes `5.41%–6.47%`/round with `0` global K-Means rebuilds (`0.9500` R@10) | `doc_locator_map.bin` (`FLOELOC1` v2 prefix+LEB128) + cross-branch Theorem 3 GC ([`v08_spfresh_bench.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/v08_spfresh_bench.json)) |
| Highly selective filters and hybrid search on BEIR FiQA | `0.1%` filters: `0.999` R@10 (uniform, `82.6%` pruned, `3.59%` pst) and `1.000` R@10 (clustered, `99.9%` pruned, `0.10%` pst) · BEIR FiQA (`648` qrels): Weighted RRF reaches `0.4777` R@10 (`0.3851` nDCG@10) | Cardinality-aware `dynamic_n_probe` + deferred-payload `0.75/0.25` weighted RRF ([`ablations_filter_selectivity.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/ablations_filter_selectivity.json), [`beir_fiqa_hybrid.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/beir_fiqa_hybrid.json)) |
| 96% to 99.5% lower cloud bills | Storing 1 billion 768d embeddings drops from `$32,187/mo` (always-on RAM) to `$161.54/mo` (cold serverless S3) or `$1,295.95/mo` (warm R2 + NVMe + 1-bit BQ RAM) | 768d vectors, 10M queries/mo, 21.9× RaBitQ compression ([`step6_final.json`](https://github.com/richardyliu/FloeDB/blob/main/docs/bench_data/step6_final.json)) |
| Concurrent cold queries share one download; instant `git branch`-style branching | 50 concurrent cold queries: `1.0000×` download amplification (`2,793` coalesced waits) · 1M-doc CoW branch: `10.9 ms` p50, `0 B` copied | Cancellation-safe Singleflight + <em>O</em>(1) manifest branching ([`step3_pufferfish.json`](https://github.com/richardyliu/FloeDB/blob/main/docs/bench_data/step3_pufferfish.json), [`step6_final.json`](https://github.com/richardyliu/FloeDB/blob/main/docs/bench_data/step6_final.json)) |

*The rest of the post covers the systems engineering: byte layouts, Rust SIMD code, cloud network behavior, bugs we hit from `v0.1` through `v0.8`, head-to-head baselines, and the gaps that still separate Floe from planetary-scale commercial services.*

---

<h2 id="architecture">2. Architecture: object storage as the source of truth</h2>

Floe separates durable state (an S3/R2/MinIO bucket) from disposable, stateless compute (query/write nodes and background indexers). All committed state lives in object storage: manifests, write-ahead logs, vector centroids, quantized binary codes, cluster-aligned posting blocks, BM25 inverted lists, and Roaring Bitmap attribute indexes.

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig0_architecture_overview.svg" alt="Floe Architecture: Object Storage as Single Source of Truth" loading="eager" decoding="async" />
  </div>
  <figcaption>Floe Architecture: Object Storage as Single Source of Truth</figcaption>
</figure>

### Workspace layout (12 crates, 70,033 Rust LOC across 80 `.rs` files)

Before writing implementation code, we froze three contract specifications ([`spec_storage_format.md`](https://github.com/richardyliu/FloeDB/blob/main/docs/spec_storage_format.md), [`spec_traits.md`](https://github.com/richardyliu/FloeDB/blob/main/docs/spec_traits.md), and [`spec_invariants.md`](https://github.com/richardyliu/FloeDB/blob/main/docs/spec_invariants.md)) and split the workspace into 12 crates (`61,032` src + `9,001` integration tests as of `v0.8`):

| Crate | LOC | Responsibility |
| :--- | ---: | :--- |
| `floe-core` | 1,251 | Domain types, schema, filter AST, slicing-by-8 Castagnoli CRC-32C, wire framing (`v1`/`v2`/`v2.1`), WAL codec |
| `floe-storage` | 2,180 | `ObjectStore` trait, `InMemoryObjectStore`, lock-striped `LocalFsObjectStore`, `RemoteObjectStore`, bounded cancellation-safe `HedgedObjectStore`, `InstrumentedObjectStore` |
| `floe-wal` | 3,986 | `ObjectStoreManifestStore`, pipelined 1-RTT `GroupCommitWalWriter`, `WalReader`, <em>O</em>(1) CoW branching, fail-closed cross-branch `gc_sweep` (incl. `doc_locator_map.bin`) |
| `floe-cache` | 1,562 | `TieredCacheObjectStore` (`256 KiB` chunks, 64B-aligned Tier-1 buffers), `ByteBoundedLru`, `NvmeChunkStore`, `watch`-based Singleflight |
| `floe-index-vec` | 14,472 | Subsampled GEMM K-Means (`matrixmultiply`), v2.1 FP16 centroids, `ParsedBlockCache` (768 MiB LRU), RaBitQ 1-bit BQ + 4-bit NEON/AVX2 SIMD, selective-load SPFresh (`doc_locator_map.bin`) |
| `floe-index-fts` | 3,670 | Deterministic tokenizer, Robertson/Lucene BM25 (`k1=1.2, b=0.75`), 128-doc LEB128 blocks, Block-Max WAND range-read executor sharing `ParsedBlockCache` |
| `floe-filter` | 3,280 | `attrs.bin` Wave-1 numeric/bool/`StringBloom256` summaries, Wave-2 Roaring Bitmaps, cardinality-aware `dynamic_n_probe`, tri-state evaluator |
| `floe-indexer` | 2,894 | Async `BackgroundIndexer`, WAL compaction, selective-load SPFresh publisher emitting `doc_locator_map.bin`, CAS manifest flip |
| `floe-query` | 5,606 | 3-wave query planner, strong WAL+tombstone merger, filtered `dynamic_n_probe`, deferred-payload weighted Hybrid RRF (`0.75/0.25`) |
| `floe-router` | 838 | Stateless 64-bit Rendezvous (HRW) router, active `/health` probes, immediate 5xx/transport failover |
| `floe-server` | 3,311 | Axum HTTP REST API, Prometheus `/metrics`, stdio MCP server, pluggable `Embedder` (`hash`, `ollama`, `openai-compat`) |
| `floe-bench` | 26,983 | `17,982` src + `9,001` integration tests: SIFT-1M, GIST-960d, BEIR FiQA, live S3/R2, ablations, `v08-hedge/wal/spfresh-bench`, adversarial QA gates |

### Why we built `InstrumentedObjectStore` and 10 hard invariants

Local NVMe tests give misleading results for object-storage engines. On a laptop SSD, accidentally downloading a 55 MB `postings.bin` file takes 12 ms, so unit tests pass while the production S3 bill grows and cold p99 hits 3 seconds.

To catch this, we wrote `InstrumentedObjectStore<S>` ([`crates/floe-storage/src/instrumented.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-storage/src/instrumented.rs#L42-L230)) on day one and enforced 10 architectural invariants in automated black-box QA gates:

1. Strict object immutability: `InstrumentedObjectStore` intercepts every `put()` and `put_if_match()`. Any overwrite attempt against `*/wal/*`, `*/indexes/*`, or `*/clusters/*` increments `immutability_violations` and fails the call immediately. Because data objects never change, caches never need to invalidate data.
2. Atomic CAS-only coordination: no Raft, ZooKeeper, or Kafka. Only `manifest.json` changes, and only via `put_if_not_exists` / `put_if_match` with monotonic `generation` increments.
3. Bounded RTTs and no full-file index downloads: every local benchmark injects a `40 ms` synthetic RTT per underlying object-store call and asserts `bq_full_get_count == 0`, `postings_full_get_count == 0`, `< 5%` BQ/postings bytes transferred per cold query, and `≤ 3` index RTT waves (`≤ 4` including `Strong` manifest).
4. Strong read-after-write consistency: once `upsert` or `delete` returns `Ok(seq)`, every `ConsistencyLevel::Strong` query reflects all mutations up to at least `seq` by merging `active_index` with all unindexed WAL segments (`wal_seq > indexed_wal_seq`).
5. From-scratch Rust: no external search or vector engine crates.
6. Singleflight coalescing: <em>N</em> concurrent cold misses on the same `(key, chunk)` trigger exactly `1×` underlying object-storage fetch.
7. Incremental maintenance with bounded write amplification: `global_kmeans_runs == 0` on incremental updates and `< 10%` write amplification per round on localized 1% to 2% mutations.
8. Zero-copy branching and safe shared-cluster GC: <em>O</em>(1) CoW branching with `0 B` copied, plus fail-closed cross-branch GC that honors `retention_ttl`.
9. No panics on the hot path, and checksummed persistence: no `unwrap()`/`expect()` on request paths; every persisted file and block carries magic bytes, a format version, and a Castagnoli CRC-32C verified on read.
10. Benchmarks on record: every milestone writes raw CSV/JSON outputs to `docs/bench_data/` and logs failures alongside wins.

---

<h2 id="wal-durability">3. Durability without consensus (<code>v0.1-wal</code>): CAS manifest and group-commit WAL</h2>

### Object layout and conditional CAS commits

Every namespace lives under `namespaces/<namespace_id>/`. Exactly one object, `manifest.json`, is mutable. It holds `generation` (monotonic `u64`), `latest_wal_seq`, `indexed_wal_seq`, the namespace `schema`, an optional `active_index` pointer, `parent_branch` metadata, the list of unindexed `wal_files`, and `retained_indexes`/`retained_wals` awaiting GC TTL expiry.

In [`crates/floe-storage/src/remote.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-storage/src/remote.rs#L126-L170), Floe maps its conditional writes directly onto `object_store 0.14` primitives, which translate directly to S3/R2/MinIO `If-None-Match: *` and `If-Match: <etag>`:

```rust
// crates/floe-storage/src/remote.rs
async fn put_if_not_exists(&self, key: &str, bytes: Bytes) -> Result<PutResult> {
    let path = Self::to_obj_path(key)?;
    let opts = PutOptions { mode: PutMode::Create, ..Default::default() };
    let res = self.inner.put_opts(&path, bytes.into(), opts).await
        .map_err(|e| Self::map_err(key, None, e))?;
    Ok(PutResult { etag: res.e_tag.unwrap_or_default() })
}

async fn put_if_match(&self, key: &str, bytes: Bytes, expected_etag: &str) -> Result<PutResult> {
    let path = Self::to_obj_path(key)?;
    let opts = PutOptions {
        mode: PutMode::Update(UpdateVersion {
            e_tag: Some(expected_etag.to_string()),
            version: None,
        }),
        ..Default::default()
    };
    // Maps NotFound / Precondition -> FloeError::PreconditionFailed
    let res = self.inner.put_opts(&path, bytes.into(), opts).await
        .map_err(|e| match e {
            ObjError::NotFound { .. } => FloeError::PreconditionFailed {
                key: key.to_string(),
                expected: Some(expected_etag.to_string()),
            },
            other => Self::map_err(key, Some(expected_etag.to_string()), other),
        })?;
    Ok(PutResult { etag: res.e_tag.unwrap_or_default() })
}
```

### Two bugs caught in Step 1

Two real bugs surfaced during Step 1 review and chaos testing, before we had built an index:

1. `crc32fast` is IEEE CRC-32, not Castagnoli CRC-32C. Our wire spec mandated Castagnoli CRC-32C (`0x82F63B78`, matching NVMe/S3/RocksDB hardware checksums), but `crc32fast` computes IEEE CRC-32 (`0xEDB88320`). We replaced it with a pure-Rust slicing-by-8 Castagnoli implementation in [`crates/floe-core/src/codec/crc32c.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-core/src/codec/crc32c.rs) verified against the RFC 3720 test vector (`crc32c(b"123456789") == 0xE306_9283`).
2. Orphaned WAL segment overwrite races. Suppose two writers observe `latest_wal_seq = N` and race to write `wal/<N+1>.wal`. If writer A writes `wal/<N+1>.wal` and crashes before updating `manifest.json`, and writer B blindly issues an unconditional `put()` to `wal/<N+1>.wal`, it silently overwrites an immutable key, which violates Invariant 1. In [`crates/floe-wal/src/writer.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-wal/src/writer.rs#L296-L320), every WAL segment is written strictly with `put_if_not_exists`; on `PreconditionFailed`, the writer advances `min_next_seq = candidate_seq.saturating_add(1)` and retries at `manifest.latest_wal_seq.saturating_add(1).max(min_next_seq)`. Orphaned `.wal` files are left untouched and reaped safely after `retention_ttl` by `gc_sweep`.

### Group commit: a 29.5× throughput difference

Issuing one S3 `PUT` per client write does not work: at 40 ms RTT you cap out at 25 writes/s per namespace, pay `$0.005` per 1,000 PUTs, and hit constant `manifest.json` CAS retries under concurrency.

`GroupCommitWalWriter` ([`crates/floe-wal/src/writer.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-wal/src/writer.rs#L213-L253)) attaches a per-namespace `NamespaceBatcher` that coalesces concurrent `append_batch` callers for a `2 ms` window (up to `max_batch_ops = 4096`), serializes them into a single `FLOEWAL1` binary segment (with per-record `record_crc32c` and trailing file CRC-32C footer), writes it via `put_if_not_exists`, commits `manifest.json` via `put_if_match`, and fans out the committed `WalSeq` to every waiting caller over a `tokio::sync::oneshot` channel.

We benchmarked 64 concurrent writers issuing 10,000 mixed operations (6,558 upserts, 2,286 overwrites, 1,156 deletes → 5,402 live docs) on `LocalFsObjectStore` with `sync_all()` per write (`docs/bench_data/step1_wal.json`):

| Mode (64 writers, 10,000 mixed ops) | Throughput | WAL segments | Batch amp | CAS PUTs | CAS conflicts | p50 / p95 / p99 latency | Lost writes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1-node group commit | `2,177.42 ops/s` | `208` | `48.08×` | `416` | `0` | `23.25 / 48.39 / 54.29 ms` | `0` |
| 8-node uncoordinated CAS | `73.92 ops/s` | `1,609` | `6.22×` | `12,807` | `9,396` | `444.01 / 2,988.10 / 5,441.98 ms` | `0` |

Both modes matched the exact in-memory `HashMap` oracle (`5,402 / 5,402` live docs, `0` immutability violations), so CAS stayed correct even under heavy contention. The 29.5× throughput gap (`2,177.4` vs. `73.9 ops/s`) is why write-heavy namespaces need consistent-hashing affinity routing (`floe-router`) to send writers to a single group-commit leader, with uncoordinated failover still safe.

### Strong read-after-write consistency and tombstone starvation

Every `ConsistencyLevel::Strong` query fetches `manifest.json` directly from object storage (bypassing RAM/NVMe caches), then executes index search and unindexed WAL tail loading (`seq > manifest.indexed_wal_seq`) concurrently via `tokio::join!`. During merge, WAL mutations win strictly by monotonic `wal_seq`: newer upserts override older indexed vectors, and `DeleteTombstone` entries suppress deleted IDs from the index.

One edge case bit us as soon as we added IVF indexing in Step 2: tombstone starvation. If the user asks for `top_k = 10` and the unindexed WAL tail deletes or moves 4 of the index's top 10 documents, querying the index for `top_k = 10` leaves only 6 results after merge. Because `manifest.wal_files` already records `op_count` for every unindexed WAL segment, `FloeQueryEngine` computes `unindexed_wal_ops` in memory and oversamples the index query to `req.top_k + unindexed_wal_ops.min(1000)`. That fixes tombstone starvation with zero extra RTTs.

---

<h2 id="binary-layouts">4. Binary layouts for object storage (<code>v0.2-ivf</code>)</h2>

In Step 1, a brute-force scan of 10 WAL files over just 10,000 `128d` vectors at 40 ms synthetic RTT took `135.94 ms` p50 and transferred 5.52 MB (100% of the corpus) per query. To scale to 1M+ vectors over object storage, the index has to minimize sequential RTT waves and transfer only a small slice of the dataset per query.

Centroid-based IVF (inverted file) maps naturally onto HTTP `Range` requests:
- Partition the vector space into <em>K</em> clusters (initially via seeded K-Means++ + `rayon`-parallel Lloyd iterations in [`crates/floe-index-vec/src/kmeans.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-index-vec/src/kmeans.rs)).
- Pack all <em>K</em> centroids and an exact byte-range directory into a single compact `centroids.bin` file fetched in Wave 1.
- Store every cluster's documents in a contiguous, self-contained struct-of-arrays (SoA) block so any probed cluster can be fetched in a single parallel `get_range` call.

### Exact wire layouts: `centroids.bin` (`v1` → `v2`) and `postings.bin` / `*.pst`

Every binary file in Floe uses strict little-endian encoding, a 16-byte `CommonHeader` (`[magic: 8B][format_version: u32][header_len: u32]`), and a trailing 4-byte Castagnoli CRC-32C footer (`crates/floe-core/src/codec/framing.rs`).

`centroids.bin` evolved from `v1` (28-byte header, 40-byte directory entries pointing into monolithic `postings.bin`/`bq_codes.bin`) to `v2` (`format_version = 2`, 44-byte header, 56-byte directory entries + packed UTF-8 key table) so Range-Read BQ and Cluster-Sharded SPFresh require 0 extra metadata fetches:

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig_layout_centroids_v2.svg" alt="Binary Wire Layout: centroids.bin v2" loading="lazy" decoding="async" />
  </div>
  <figcaption>Binary Wire Layout: centroids.bin v2</figcaption>
</figure>

Each cluster postings block is either sliced out of monolithic `postings.bin` (`v1`) or stored at offset `16` inside an immutable single-cluster `<cluster_ulid>.pst` (`v2`, magic `FLOEPST1`). Either way it is a self-verifying SoA block whose vector matrix is padded to a 64-byte boundary (`pad = (64 - (24 + 12 * doc_count) % 64) % 64`):

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig_layout_cluster_block.svg" alt="Binary Wire Layout: Sharded .pst and 64B-Aligned SoA ClusterBlock" loading="lazy" decoding="async" />
  </div>
  <figcaption>Binary Wire Layout: Sharded .pst and 64B-Aligned SoA ClusterBlock</figcaption>
</figure>

### Zero-copy, alignment-safe decoding and parallel range reads

One trap with Rust `bytes::Bytes`: even if you pad `vectors` to a 64-byte offset *inside* a cluster block, the heap buffer returned by `get_range` or reassembled across 128 KiB cache chunks is not guaranteed to start on a 4-byte boundary. Casting `&[u8]` to `&[f32]` via `from_raw_parts` without checking is undefined behavior.

In [`crates/floe-index-vec/src/format.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-index-vec/src/format.rs#L1380-L1452), `ClusterBlockSlice::score_top_k` checks alignment safely at runtime via `slice::align_to::<f32>()`, uses the SIMD zero-copy path whenever aligned, falls back to stack-buffer `f32::from_le_bytes` copying otherwise, and maintains a bounded `top_k` min-heap so `doc_id` UTF-8 strings and JSON payloads are never parsed for losing candidates:

```rust
// crates/floe-index-vec/src/format.rs (lines 1399-1450, trimmed)
let vec_bytes = read_slice(self.key, self.block, self.vectors_off, dc * dim * 4)?;
let aligned_slice: Option<&[f32]> = if cfg!(target_endian = "little") {
    // SAFETY: `align_to` validates pointer alignment at runtime.
    let (prefix, aligned, suffix) = unsafe { vec_bytes.align_to::<f32>() };
    if prefix.is_empty() && suffix.is_empty() { Some(aligned) } else { None }
} else {
    None
};
let mut scratch = if aligned_slice.is_none() { vec![0.0f32; dim] } else { Vec::new() };
let mut heap: BinaryHeap<MinScoreEntry> = BinaryHeap::with_capacity(top_k + 1);
// Score vectors only; defer `doc_id(slot)` & `attributes(slot)` strictly to <= top_k winners.
for slot in candidate_slots {
    let score = match aligned_slice {
        Some(floats) => score_vector_simd(metric, query, &floats[slot * dim..(slot + 1) * dim]),
        None => {
            copy_unaligned_f32(&vec_bytes[slot * dim * 4..(slot + 1) * dim * 4], &mut scratch);
            score_vector_simd(metric, query, &scratch)
        }
    };
    push_top_k(&mut heap, slot, score, top_k);
}
```

On the network side, [`crates/floe-index-vec/src/reader.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-index-vec/src/reader.rs#L479-L497) resolves each probed cluster's object key (`*.pst` or `postings.bin`) and byte range from `centroids.bin`, then fans out all range reads concurrently in a single RTT wave via `futures::future::try_join_all`.

On our initial Step 2 benchmark (`100,000 × 128d` Cosine, `K = 781`, `40 ms` synthetic RTT, [`docs/bench_data/step2_ivf_curve.json`](https://github.com/richardyliu/FloeDB/blob/main/docs/bench_data/step2_ivf_curve.json)), cold queries stayed close to `3 × 40 ms = 120 ms` plus local compute while reading a small fraction of the 55.48 MB `postings.bin`:

| `n_probe` | Cold p50 (ms) | Cold p99 (ms) | Obj-store RTTs | `get_range` calls | `postings.bin` read |
| ---: | ---: | ---: | ---: | ---: | ---: |
| `4` | `129.34` | `222.87` | `3.00` (`2` index) | `4.0` | `0.538%` (`298.5 KB` pst / `733.8 KB` total) |
| `8` | `131.06` | `135.32` | `3.00` (`2` index) | `8.0` | `1.061%` (`588.7 KB` pst / `1.02 MB` total) |
| `16` | `132.60` | `141.31` | `3.00` (`2` index) | `16.0` | `2.110%` (`1.17 MB` pst / `1.61 MB` total) |
| `32` | `135.62` | `245.53` | `3.00` (`2` index) | `32.0` | `4.158%` (`2.31 MB` pst / `2.74 MB` total) |

*(Don't trust Step 2's `1.0000` recall yet. Section 9 explains why that synthetic distribution was misleading and what happened when we ran Floe on real TEXMEX SIFT-1M.)*

---

<h2 id="elastic-cache">5. The 3-tier elastic cache and Singleflight (<code>v0.3-cache</code>)</h2>

Cold S3 queries take 130 to 500 ms. That is fine for the first query after a namespace has slept for three weeks, but too slow for an interactive agent or SaaS user issuing 20 follow-up queries in a row.

Because Invariant 1 guarantees that every WAL segment, index file, and cluster block is immutable forever, caching is much simpler than in a traditional B-tree database: data blocks need no cache invalidation protocol. New commits point `manifest.json` at new immutable ULIDs, and old cached blocks age out of the LRU.

### Three-tier architecture (`floe-cache` + `floe-router`)

`TieredCacheObjectStore<S>` ([`crates/floe-cache/src/tiered.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-cache/src/tiered.rs#L82-L326)) wraps any `ObjectStore` transparently behind three tiers:

1. Tier 1, RAM `ByteBoundedLru` ([`crates/floe-cache/src/lru.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-cache/src/lru.rs)): byte-capacity-bounded concurrent LRU holding hot `centroids.bin`, BQ blocks, and recently scanned cluster chunks.
2. Tier 2, local NVMe chunk cache (`NvmeChunkStore`) ([`crates/floe-cache/src/nvme.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-cache/src/nvme.rs)): splits range reads along aligned `128 KiB` boundaries (`split_range`) and stores each chunk in a flat 128-bit FNV-1a-hashed `.chunk` file prefixed with magic `FCK1` + key/bounds metadata and suffixed with a Castagnoli CRC-32C trailer. Writes use temp-file + `sync_data` + atomic `rename`; corrupt or truncated chunks on disk are deleted and treated as clean cache misses (auto-healing from S3).
3. Tier 3, object storage with cancellation-safe Singleflight: on a RAM+NVMe miss, callers race on a `DashMap<CacheKey, Arc<InFlightSlot>>` holding a `tokio::sync::watch::Sender`. One leader fetches from S3, populates NVMe and RAM, removes the slot, and broadcasts the `Bytes` to all waiting followers. A RAII `SingleflightLeaderGuard` implements `Drop` so if the leader task is cancelled mid-flight (e.g., client HTTP disconnect), the entry is immediately removed and followers receive an error instead of hanging forever.

To maximize cache hit rates across multiple stateless query nodes, `RendezvousRouter` ([`crates/floe-router/src/rendezvous.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-router/src/rendezvous.rs#L54-L127)) hashes `(node_id, namespace_id)` with FNV-1a + SplitMix64 avalanche mixing (Highest Random Weight). Every request for `namespace_id` lands on the same warm node; if that node dies or returns `5xx`, the router immediately fails over to the next highest-weight healthy node (`0` errors across 10 pre-kill + 20 post-kill queries in Step 3's 3-node failover test).

### The latency staircase and lazy payload decoding

When we first ran the Step 3 benchmark on 500,000 × 128d vectors (`K = 1,024`, `n_probe = 16`, `40 ms` synthetic RTT, `128 KiB` NVMe chunks), Hot RAM p50 missed our `< 5 ms` target. Profiling showed why: we were decoding UTF-8 `doc_id`s and JSON `attributes` for all ~4,000 scanned candidates across 16 probed clusters before selecting the top 10. Switching `ClusterBlockSlice` to score contiguous `vectors` into a bounded `top_k` heap and decode metadata *only* for the surviving 10 winners cut Hot RAM p50 to `4.44 ms`.

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig1_tiered_cache_staircase.svg" alt="Floe 3-Tier Elastic Cache Staircase and Singleflight Coalescing" loading="lazy" decoding="async" />
  </div>
  <figcaption>Floe 3-Tier Elastic Cache Staircase and Singleflight Coalescing</figcaption>
</figure>

*Figure 1a shows the live `v0.8` 3-tier staircase on AWS S3 (`us-east-2`) and Cloudflare R2 (`auto`) (`500k` SIFT-1M, `K=2,048`, `n_probe=64`, `0.971` R@10, `256 KiB` chunks + parsed Tier-1 RAM): Cold `835 / 1,498 ms` → Warm(E) `5.05 / 5.93 ms` → Hot(E) `0.47 / 0.42 ms` (`1,767×–3,594×` speedup). Below is our earlier Step 3 local synthetic staircase (`40 ms` RTT, `128 KiB` chunks, [`docs/bench_data/step3_pufferfish.json`](https://github.com/richardyliu/FloeDB/blob/main/docs/bench_data/step3_pufferfish.json)) alongside Figure 1b's 50-way Singleflight burst:*

| Tier and consistency (`500k × 128d`, `n_probe=16`, `40 ms` RTT) | p50 (ms) | p95 (ms) | p99 (ms) | Obj-store RTTs | Obj-store bytes |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Cold (`Strong`) | `405.34` | `470.61` | `503.71` | `3.00` | `5,033,126 B` (`1.81%` of `277.3 MB`) |
| Warm NVMe (`Strong`) | `52.77` | `61.09` | `63.46` | `1.00` | `5,400 B` (`manifest.json` only) |
| Hot RAM (`Strong`) | `50.22` | `67.56` | `76.91` | `1.00` | `5,400 B` (`manifest.json` only) |
| Warm NVMe (`Eventual`, `evict_ram()`) | `11.60` | `13.93` | `14.23` | `0.00` | `0 B` (`17.0` NVMe hits) |
| Hot RAM (`Eventual`) | `4.44` | `7.55` | `7.72` | `0.00` | `0 B` (`18.0` RAM hits) |

The `Strong` and `Eventual` rows differ by one round trip. `Strong` pays exactly 1 RTT (`~40 ms`) to verify `manifest.json` (`5,400 B`) against object storage even when every index byte is hot in RAM (`50.22 ms`). `Eventual` (TTL-bounded in-process manifest caching) drops to `11.60 ms` on Warm NVMe and `4.44 ms` on Hot RAM, a 91.2× median speedup over cold object storage.

In the right panel of Figure 1, 50 simultaneous cold queries against one namespace downloaded `5,519,982 B` across `57` object-store operations, byte-for-byte the same as a single cold query (`1.0000×` amplification, `2,793` coalesced chunk waits, `516.8 ms` total wall time vs. `276.0 MB` uncoalesced).

---

<h2 id="rabitq-simd">6. RaBitQ 1-bit quantization, hand-written SIMD, and range-read BQ (<code>v0.4</code> + <code>v0.7</code>)</h2>

At 768 dimensions (3,072 bytes/vector), fetching full FP32 `postings.bin` blocks for 32 to 64 probed clusters still pushes tens of megabytes per query and fills the RAM cache quickly. In `v0.4`, we implemented RaBitQ-inspired 1-bit binary quantization ([`crates/floe-index-vec/src/bq.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-index-vec/src/bq.rs)) paired with hand-written ARM64 NEON and x86_64 AVX2/FMA SIMD kernels ([`crates/floe-index-vec/src/simd.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-index-vec/src/simd.rs)).

### How Floe's RaBitQ quantizer works

Naive sign quantization (`sign(x)`) fails badly when vector coordinates are anisotropic or clustered around an off-origin centroid. Floe's `RabitqRotator` follows three steps:

1. Cluster-centered residuals: Subtract the assigned centroid <strong>μ</strong><sub><em>c</em></sub> from each database vector (unit-normalized first for Cosine): <strong>r</strong><sub><em>i</em></sub> = <strong>x</strong><sub><em>i</em></sub> − <strong>μ</strong><sub><em>c</em></sub>.
2. Deterministic randomized fast Walsh-Hadamard transform (FWHT): Pad <em>D</em> to <em>P</em> = max(64, next_pow2(<em>D</em>)), multiply by deterministic ±1 signs <em>D</em><sub>signs</sub> seeded from `rotation_seed` (`ChaCha8Rng`), and run an <em>O</em>(<em>P</em> log <em>P</em>) in-place Walsh-Hadamard transform:
   <div class="equation"><math display="block" xmlns="http://www.w3.org/1998/Math/MathML"><msub><mover><mi mathvariant="bold">r</mi><mo>~</mo></mover><mi>i</mi></msub><mo>=</mo><mfrac><mn>1</mn><msqrt><mi>P</mi></msqrt></mfrac><msub><mi>H</mi><mi>P</mi></msub><msub><mi>D</mi><mtext>signs</mtext></msub><msub><mi mathvariant="bold">r</mi><mi>i</mi></msub></math></div>
   The random orthogonal rotation spreads energy uniformly across all <em>P</em> coordinates so every sign bit carries equal information.
3. 1-bit packing with unbiased correction: Pack `sign(r̃_i) >= 0` into `P / 64` `u64` words, and store two `f32` scalars per vector: the exact residual norm ‖<strong>r</strong><sub><em>i</em></sub>‖<sub>2</sub> and the RaBitQ inner-product correction factor:
   <div class="equation"><math display="block" xmlns="http://www.w3.org/1998/Math/MathML"><msub><mi>c</mi><mi>i</mi></msub><mo>=</mo><mfrac><msub><mrow><mo>‖</mo><msub><mover><mi mathvariant="bold">r</mi><mo>~</mo></mover><mi>i</mi></msub><mo>‖</mo></mrow><mn>1</mn></msub><mrow><msqrt><mi>P</mi></msqrt><mo>&#x2009;</mo><msub><mrow><mo>‖</mo><msub><mi mathvariant="bold">r</mi><mi>i</mi></msub><mo>‖</mo></mrow><mn>2</mn></msub></mrow></mfrac></math></div>

On disk and in RAM, total BQ storage (including block headers, `internal_ids`, `norms`, and `corrections`) shrinks vector footprint by `18.11×` at 128d (`512 B → 28.3 B/vec`, `32.0×` code-only) and `21.90×` at 768d (`3,072 B → 140.3 B/vec`, `24.0×` code-only).

### Why symmetric 1-bit query quantization collapsed, and how 4-bit asymmetric bit-planes fixed it

On our first Step 4 QA run, disabling BQ scored `0.9960–1.0000` Recall@10 on SPFresh-maintained clusters, while enabling symmetric 1-bit query BQ dropped recall to `0.4200` (32d) and `0.7720` (128d).

The cause: once SPFresh splits dense regions into tight sub-clusters, residual norms ‖<strong>x̂</strong><sub><em>i</em></sub> − <strong>μ</strong><sub><em>c</em></sub>‖<sub>2</sub> shrink sharply. Quantizing the *un-centered* query <strong>q̂</strong> to 1 bit injected quantization noise larger than the true intra-cluster inner-product differences ⟨<strong>q̂</strong>, <strong>x̂</strong><sub><em>i</em></sub> − <strong>μ</strong><sub><em>c</em></sub>⟩.

The fix left database codes 100% 1-bit on disk (`18.1×–21.9×` compression untouched) while changing query scoring to centroid-centered query residuals (<strong>q</strong> − <strong>μ</strong><sub><em>c</em></sub>) quantized into 4-bit asymmetric query bit-planes (<em>P</em><sub>0</sub>, <em>P</em><sub>1</sub>, <em>P</em><sub>2</sub>, <em>P</em><sub>3</sub>). Instead of a single `XOR + popcount`, Stage 1 evaluates a weighted bitwise `AND + popcount`:

<div class="equation"><math display="block" xmlns="http://www.w3.org/1998/Math/MathML"><msub><mtext>weighted</mtext><mi>i</mi></msub><mo>=</mo><munderover><mo>∑</mo><mrow><mi>b</mi><mo>=</mo><mn>0</mn></mrow><mn>3</mn></munderover><msup><mn>2</mn><mi>b</mi></msup><mo>·</mo><mtext>popcount</mtext><mo>(</mo><msub><mi>P</mi><mi>b</mi></msub><mo>&amp;</mo><msub><mi mathvariant="bold">b</mi><mi>i</mi></msub><mo>)</mo></math></div>

That change lifted streaming SPFresh Recall@10 from `0.7720` to `0.9520` (`0.9960` at `8×` oversampling on 100k × 128d while reading just `1.051%` of `postings.bin`).

### Hand-written NEON SIMD kernel (`simd.rs`)

Because `words_per_vec == 2` (128 bits = one 16-byte NEON register) had high per-vector reduction overhead (`3.53×` on our first attempt), we wrote a 4-vector unrolled NEON kernel in [`crates/floe-index-vec/src/simd.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-index-vec/src/simd.rs#L1104-L1157) that keeps live SIMD registers `≤ 13` (zero stack spills) and combines all 4 bit-planes in `u8` lanes before pairwise widening (`vpaddlq_u8 → vpaddlq_u16 → vpaddq_u32`):

```rust
// crates/floe-index-vec/src/simd.rs (lines 1127-1157, ARM64 NEON 4-bit asymmetric RaBitQ)
macro_rules! weighted_u8 {
    ($bx:expr) => {{
        let c0 = vcntq_u8(vandq_u8(q0, $bx));
        let c1 = vcntq_u8(vandq_u8(q1, $bx));
        let c2 = vcntq_u8(vandq_u8(q2, $bx));
        let c3 = vcntq_u8(vandq_u8(q3, $bx));
        let s01 = vaddq_u8(c0, vshlq_n_u8::<1>(c1));
        let s23 = vaddq_u8(vshlq_n_u8::<2>(c2), vshlq_n_u8::<3>(c3));
        vaddq_u8(s01, s23)
    }};
}
while i + 4 <= count {
    let base = pb.add(i * 16);
    let (bx0, bx1, bx2, bx3) = (
        vld1q_u8(base), vld1q_u8(base.add(16)),
        vld1q_u8(base.add(32)), vld1q_u8(base.add(48)),
    );
    let rb = reduce4!(vcntq_u8(bx0), vcntq_u8(bx1), vcntq_u8(bx2), vcntq_u8(bx3));
    let rw = reduce4!(weighted_u8!(bx0), weighted_u8!(bx1), weighted_u8!(bx2), weighted_u8!(bx3));
    vst1q_u32(out_p_ptr.add(i), rb);
    vst1q_u32(out_w_ptr.add(i), rw);
    i += 4;
}
```

On Apple M4 Max (1,000-vector Criterion batches), this lifted `bq_and_popcount_4bit` to `9.47×` (`1024b`) and `9.70×` (`2048b`), `bq_xor_popcount` to `7.71×` / `7.25×`, and FP32 rerank kernels (`vfmaq_f32`) to `4.39×–9.80×` over the portable scalar baseline.

### The `v0.6` scaling cliff: full-file `bq_codes.bin` downloads, fixed by 3-wave range-read BQ (`v0.7`)

From `v0.4` through `v0.6`, we had a hidden architectural flaw: Wave 1 downloaded the entire monolithic `bq_codes.bin` alongside `centroids.bin` in parallel. At 100k × 128d (`2.8 MB`), that seemed harmless. At 500k × 128d (`14.02 MB`), every cold query downloaded and CRC-verified 14 MB just to inspect 32 of 2,048 clusters, and even Warm NVMe (`39.37 ms`) and Hot RAM (`11.74 ms`) paid full-file CRC/slice overhead. At 10M × 768d (`1.4 GB` of BQ codes), the Wave-1 full-file prefetch would have made serverless cold starts unworkable.

In `v0.7`, we embedded `bq_padded_bits`, `bq_rotation_seed`, and per-cluster `.bq` object keys directly in `centroids.bin` `v2`, set `full_bq_prefetch_threshold_bytes = 0` by default, and moved to 3-Wave Range-Read BQ ([`crates/floe-index-vec/src/reader.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-index-vec/src/reader.rs#L470-L561)):
- Wave 1: Fetch `centroids.bin` only (`0` full BQ GETs).
- Wave 2: Parallel `get_immutable_range` for only the `n_probe` selected clusters' `.bq` blocks (for legacy `v1` monolithic snapshots, batching the 40-byte `[0..40]` header range in the same parallel Wave 2). Verify each block's `block_crc` and run 4-bit RaBitQ SIMD Stage-1 scoring.
- Wave 3: Parallel `get_immutable_range` for only the clusters containing surviving top-<em>M</em> Stage-1 candidates (`*.pst`), followed by exact FP32 SIMD reranking.

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig3_bq_range_and_simd.svg" alt="Range-Read BQ A/B, 1-Bit RaBitQ Footprint Compression, and NEON SIMD Speedups" loading="lazy" decoding="async" />
  </div>
  <figcaption>Range-Read BQ A/B, 1-Bit RaBitQ Footprint Compression, and NEON SIMD Speedups</figcaption>
</figure>

On the controlled A/B benchmark over 500,000 × 128d SIFT-1M (`K = 2,048`, `n_probe = 32`, `12×` BQ, `40 ms` RTT, [`docs/bench_data/v07_bq_comparison.json`](https://github.com/richardyliu/FloeDB/blob/main/docs/bench_data/v07_bq_comparison.json)):
- BQ bytes read per cold query fell 51.0×: from `14,016,428 B` (100.0%, 25 full GETs) down to `274,818 B` (1.95%, 0 full GETs).
- Even though Range-Read BQ adds a parallel Wave-2 RTT on cold misses, cold p50 was slightly faster (`486.18 → 485.43 ms`) because avoiding a 14 MB read+CRC outweighed the extra 40 ms parallel RTT.
- Warm NVMe p50 dropped 3.73× (`39.37 → 10.57 ms`) and Hot RAM p50 dropped 2.47× (`11.74 → 4.75 ms`) with identical `0.9400` Recall@10.

---

<h2 id="spfresh-gc">7. SPFresh incremental maintenance, cluster-sharded storage, and fail-closed GC (<code>v0.4</code> + <code>v0.6</code> + <code>v0.7</code>)</h2>

Running global K-Means from scratch on every WAL compaction is fine for a static dataset and unusable for a live workspace receiving continuous edits. Following the SPFresh design ([`crates/floe-index-vec/src/spfresh.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-index-vec/src/spfresh.rs)), `BackgroundIndexer` runs initial K-Means++ only when `active_index` is `None`. On every subsequent compaction (`global_kmeans_runs == 0`):
- New upserts route directly to their nearest existing centroid.
- Deletes remove existing slots and increment each cluster's `deleted_count`.
- Localized split: Any cluster exceeding `s_max` (default `512`) runs a localized 2-means split into two child clusters.
- Localized merge / reassign: Any cluster dropping below `s_min` (`16`) or exceeding `tombstone_ratio_threshold` (`0.30`) reassigns its surviving vectors to their nearest neighboring centroids.

In Step 4's streaming stress test (`50k` initial + `50k` streamed upserts + `10k` deletes across 5 rounds → `90,000` live docs, `523` clusters), Floe executed `474` splits and `207` merges with `global_kmeans_runs == 0` and `0.9520` Recall@10.

### War story 1: K-Means CPU cost solved, but write amplification still at 100.78%

That Step 4 result looked good until we measured bytes written to object storage during incremental updates in `v0.6`.

Even though SPFresh only changed ~2.5% of clusters per round (`2,400` upserts + `157` deletes over 3 rounds on `200,000 × 128d` SIFT-1M, `K = 1,024`), `v0.6` stored all 1,024 clusters inside a single monolithic `postings.bin` and monolithic `bq_codes.bin`. Under Invariant 1 (immutable objects), changing one document forced Floe to re-upload the entire `115.3 MB` index. That produced `100.78%` write amplification per round (`302.35%` cumulative = `348.57 MB` written across 3 small rounds).

In `v0.7`, we moved to cluster-sharded immutable storage (`StorageLayout::ClusterSharded`):
1. Every cluster's postings and BQ codes live in their own write-once objects: `namespaces/<ns>/clusters/<cluster_ulid>.pst` and `<cluster_ulid>.bq`.
2. Persistent `cluster_id`s and zero-rewrite reuse: renumbering cluster IDs or global `internal_id`s during compaction would invalidate the `block_crc` stored inside untouched `.pst` files. Instead, `apply_spfresh_update_sharded` preserves the exact `cluster_id`, `centroid`, `prior_internal_ids`, and `ReusableClusterRef` on every clean cluster and copies only its 56-byte directory entry into the new snapshot's `centroids.bin` (`0` bytes rewritten). Only dirty, newly split, or merge-target clusters upload fresh `<ulid>.{pst,bq}` objects.
3. BM25 `wal_seq` locator verification and pure-vector `doc_locator` elision: reused clusters keep their original `internal_id`s, while BM25 assigns dense IDs independently and verifies `view.wal_seq(slot) == loc.wal_seq` on `v2` snapshots. On pure-vector namespaces (`fts_fields.is_empty()`), we also noticed that writing an unqueryable 16 B/doc `doc_locator` table wasted 3.2 MB (~2.8%) per round; omitting it when `field_count == 0` shaved another 2.8 percentage points off WA.

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig4_spfresh_write_amplification.svg" alt="SPFresh Monolithic vs Selective-Load Cluster-Sharded Read & Write Amplification" loading="lazy" decoding="async" />
  </div>
  <figcaption>SPFresh Monolithic vs Selective-Load Cluster-Sharded Read & Write Amplification</figcaption>
</figure>

In `v0.8`, adding a compact prefix-compressed + LEB128 `doc_locator_map.bin` (`FLOELOC1`) per snapshot also removed `v0.7`'s 100% compaction read amplification: incremental compaction loads only dirty, split, or merged `.pst` blocks (`4.66%–4.77%` of prior postings read = `21.2×` lower read amplification). Across `200,000 × 128d` SIFT-1M (`K = 1,024`, 3 rounds, [`docs/bench_data/v07_spfresh_wa.json`](https://github.com/richardyliu/FloeDB/blob/main/docs/bench_data/v07_spfresh_wa.json) & [`paper/data/v08_spfresh_bench.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/v08_spfresh_bench.json)):

| Storage layout | Global K-Means | Prior `.pst` read / rd | Avg WA / round | Clean clusters reused | Dirty rewritten | Splits / merges | Post-update Recall@10 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `v0.6` monolithic | `0` | `100.00%` | `100.78%` | `0` (`0.0%`) | `3,068` | `6 / 5` | `0.9440` |
| `v0.7` cluster-sharded | `0` | `100.00%` | `5.50%` | `2,992` (`97.5%`) | `76` (`2.5%`) | `6 / 5` | `0.9440` |
| `v0.8` selective-load (`doc_locator_map.bin`) | `0` | `4.72%` (21.2× lower) | `6.47%` (`5.41%` live S3/R2) | `2,997` (`98.1%`) | `58` (`1.9%`) | `2 / 8` | `0.9500` |

### Zero-copy CoW branching and fail-closed cross-branch GC

Because snapshots, WALs, and `v2` cluster objects are immutable, copy-on-write namespace branching (`branch_namespace(src_ns, dst_ns)`) is cheap: it reads `src_ns/manifest.json` and writes a new `dst_ns/manifest.json` via `create_if_absent` referencing the exact same `active_index` prefix and `wal_files` snapshot (`parent_branch` recorded). On a 1,000,000-document namespace, creating 10 writable branches took `10.934 ms` p50 (`14.197 ms` p99) with an average manifest size of `635 B` and `0 B` of index or WAL bytes copied, with 4-way divergent write isolation verified ([`docs/bench_data/step6_final.json`](https://github.com/richardyliu/FloeDB/blob/main/docs/bench_data/step6_final.json)).

Shared immutable cluster objects across CoW branches, however, make garbage collection (`gc_sweep` in [`crates/floe-wal/src/gc.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-wal/src/gc.rs#L50-L362)) prone to subtle races. We hardened `gc_sweep` with four fail-closed defenses:

1. Cross-namespace `centroids.bin` traversal: `gc_sweep` lists every manifest under `namespaces/`, collects all active and non-expired `retained_indexes`, and parses every snapshot's `centroids.bin` (`extract_centroids_cluster_keys` in `floe-core`, avoiding circular crate dependencies) to build the global live set of `.pst`/`.bq` cluster keys, including objects owned under a parent namespace prefix referenced by child branches.
2. Pre-delete TOCTOU re-scan with abort-on-churn: during the Step 6 cold-start audit, we caught a TOCTOU window: if branch `b` is forked from `a` and `a` is deleted between `list_prefix("namespaces/")` and `load(a)`, ignoring `NotFound` could miss `b`'s inherited references. `gc_sweep` now runs a bounded pre-delete re-scan loop (`MAX_RESCAN_RETRIES = 3`); if any manifest disappears mid-scan and churn persists, it aborts all deletions for that sweep.
3. Fail closed on unreadable `centroids.bin`: if any live snapshot's `centroids.bin` returns `NotFound` or `CorruptData` (`!all_centroids_ok`), `gc_sweep` refuses to delete *any* `.pst`/`.bq` cluster object rather than guessing.
4. Crash-safe deletion ordering and ULID TTLs: when deleting an expired index directory, `gc_sweep` deletes data files first and `index_meta.json` last so `created_at_ms` age metadata survives an interrupted sweep; orphan `.pst`/`.bq` files decode their creation timestamp straight from the filename ULID and are protected until `retention_ttl` expires.

Under `v0.7`'s multi-branch GC chaos audit (`parent`, `child_a`, `child_b` executing `182` concurrent queries across active, branched, and superseded snapshots), `gc_sweep` reclaimed `76` superseded `.pst`/`.bq` cluster objects + `5` index + `4` WAL objects, protected `249` live/shared objects, and recorded `0` missing/corrupt errors and `0` immutability violations.

---

<h2 id="bm25-hybrid">8. Beyond vectors: BM25 Block-Max WAND, Roaring filters, and hybrid RRF (<code>v0.5-hybrid</code>)</h2>

Pure vector search struggles with exact identifiers (`ERROR_CODE_4092`, function names, SKU codes) and strict multi-tenant predicates (`WHERE tenant_id = 'b007' AND created_at >= ...`). In `v0.5-hybrid`, we built range-readable full-text search (`floe-index-fts`) and cluster-aware metadata filtering (`floe-filter`) on the same object-storage design.

### Range-readable BM25 with Block-Max WAND

- `bm25_dict.bin` (`FLOEFDI1`): Stores corpus stats (`total_docs`, per-field `avg_doc_len`, `k1=1.2`, `b=0.75`), byte ranges for `doc_lens` and `doc_locator`, and a sorted array of `"{field}\0{term}"` entries pointing to each term's posting list plus its `max_term_score`.
- `bm25_postings.bin` (`FLOEFPS1`): Stores each term's postings in 128-document blocks containing `[block_max_doc_id: u32][block_max_score: f32][LEB128 delta doc_ids][tf: u16 array]` plus a per-block `block_crc`, followed by per-field `doc_lens` and a 16-byte `doc_locator` table mapping `internal_id → (cluster_id, slot, wal_seq)`.

During query execution ([`crates/floe-index-fts/src/reader.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-index-fts/src/reader.rs)), Wave 1 fetches `bm25_dict.bin`, Wave 2 issues parallel `get_range` calls for only the query terms' posting lists and the queried field's `doc_lens`, and executes Block-Max WAND early termination, skipping any 128-doc block whose upper-bound score sum cannot beat the current <em>k</em>-th heap threshold. Only the final winning `top_k` IDs resolve `doc_locator` and fetch their `doc_id`/payload from `postings.bin` / `*.pst`.

One numerical detail: computing `block_max_score` in `f64` with `+ 1e-5` rounding slack prevented floating-point boundary mismatches from falsely pruning a tied winner. Against an independent exact Robertson/Lucene BM25 oracle on 100k docs ([`docs/bench_data/step5_hybrid.json`](https://github.com/richardyliu/FloeDB/blob/main/docs/bench_data/step5_hybrid.json)), Floe achieved `0.00e0` max score delta, pruned `195.2` blocks (`47.8%` of `408.7` total), and touched only `1.479%` of `postings.bin` (`0` full GETs).

### Cluster-aware Roaring Bitmap filtering and tri-state logic

Pre-filtering vs. post-filtering is a classic ANN failure mode: post-filtering at 1% selectivity returns 0 results, while naive pre-filtering scans the entire index. `attrs.bin` (`FLOEATR1`, [`crates/floe-filter/src/format.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-filter/src/format.rs)) splits metadata into two range-readable waves aligned to IVF clusters:

- Wave 1 (`[0 .. summary_total_len]`, verified by `summary_crc32c`): Per-cluster numeric `[min_val, max_val]`, boolean presence flags, and a 256-bit `StringBloom256` filter (3 probes via double-hashed `splitmix64` over FNV-1a) per categorical field. Any cluster that *cannot* match the `FilterExpr` AST is pruned before touching a single vector or Roaring Bitmap.
- Wave 2 (parallel `get_range` per surviving probed cluster): Per-cluster serialized `RoaringBitmap`s (mapping local slots `0..doc_count`) for categorical attributes and contiguous `i64`/`f64` columnar arrays for range predicates.

We hit two real bugs while hardening `floe-filter` and `floe-query`:
1. Tri-state `Wave2Mask::UpperBound` for negated conjuncts: cold-start review caught that when `FilterExpr::And` contained one indexed filterable predicate and one unindexed attribute, returning `Wave2Mask::Exact(bm)` caused an enclosing `FilterExpr::Not(...)` to invert a superset mask into false negatives. Introducing tri-state `Wave2Mask::Exact | UpperBound | Unknown` forces `Not(UpperBound)` to degrade safely to `Unknown` (post-fetch exact `eval_filter`).
2. Balancing recall against the `< 5%` `postings.bin` budget under selectivity: under 1% uniform selectivity, `dynamic_n_probe` expands cluster probing so recall stays high, but uncapped `bq_oversample = 16` spilled slightly over our 5% postings budget (`5.219%`), while blindly down-capping `bq_oversample` to `2–3` dropped 50%-selectivity recall to `0.6800`. Preserving full `bq_oversample >= 16` whenever `surviving_clusters <= cluster_count * 35 / 1000` and bounding Stage-2 slots above that threshold fixed both cases.

With Reciprocal Rank Fusion (RRF, `k = 60`) and configurable weighted fusion, both merged with unindexed WAL docs, the Step 5 results were (`100k × 128d` Cosine, `K = 781`, `40 ms` synthetic RTT, [`docs/bench_data/step5_hybrid.json`](https://github.com/richardyliu/FloeDB/blob/main/docs/bench_data/step5_hybrid.json)):

| Workload (`100k × 128d`, `40 ms` RTT) | Recall@10 | Cold p50 (ms) | Warm NVMe p50 (ms) | Hot RAM p50 (ms) | `postings.bin` read | Full GETs | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| Filtered vector (`50%`) | `0.9800` | `385.66` | `13.59` | `4.70` | `1.547%` | `0` | `16.0` clusters probed |
| Filtered vector (`10%`) | `1.0000` | `403.97` | `12.00` | `4.43` | `1.849%` | `0` | `5.0` clusters pruned |
| Filtered vector (`1%`) | `1.0000` | `510.77` | `14.61` | `6.08` | `2.874%` | `0` | `221.0` clusters pruned, `31.1` probed |
| Pure BM25 (Block-Max WAND) | `1.0000` | `573.92` | `33.79` | `22.84` | `1.479%` | `0` | `195.2` blocks pruned, `0.00e0` delta |
| Hybrid RRF (`k = 60`) | `1.0000` | `851.00` | `42.10` | `29.73` | `6.109%` (`vec+fts`) | `0` | `MRR@10 = 1.0000` |

---

<h2 id="benchmarks">9. Real-world benchmarks, live S3 and R2, baselines, and <code>v0.8</code> hardening</h2>

### War story 2: why our early `1.0000` recall curve was misleading (commit `d70af30`)

Look back at Step 2 (`docs/bench_data/step2_ivf_curve.json`): `n_probe = 4` out of `781` clusters hit `1.0000` Recall@10. Anyone who has tuned ANN indexes should distrust that number.

Our early `v0.2` through `v0.6` synthetic generator drew vectors from well-separated isotropic Gaussian modes. When queries sit deep inside isolated balls, even a lazy IVF index with `n_probe = 4` finds 100% of true nearest neighbors. That says nothing about real-world embeddings that straddle cluster boundaries.

In `v0.7` and `v0.8`, we built native `.fvecs`/`.ivecs` parsers, a SHA-256-verified TEXMEX SIFT-1M downloader (`floe-bench dataset fetch-sift1m`), TEXMEX GIST-960d and BEIR FiQA (768d BGE) pipelines, and an offline `hard_zipf_isotropic_fallback` generator (`crates/floe-bench/src/datasets.rs`). Matching the offline fallback mode count to `init_k` in commit [`d70af30`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-bench/tests/v07_hardening_gate.rs#L934-L942) also fixed an offline test quirk without touching engine code.

### What changed from `v0.7` to `v0.8`

After `v0.7` shipped and we ran our first head-to-head benchmarks against `hnswlib`, Qdrant, LanceDB, live AWS S3, and live Cloudflare R2, six bottlenecks stood out. `v0.8` addressed each of them:

1. Parsed Tier-1 RAM cache (`ParsedBlockCache`, 768 MiB LRU): In `v0.7`, Hot RAM p50 on SIFT-1M sat at `5–13 ms` because every query re-ran Castagnoli CRC-32C and binary slice decoding over cached `Bytes`. `v0.8` caches pre-CRC-verified, 64B-aligned `Arc<ParsedCentroids>`, `Arc<ParsedBqBlock>`, and `Arc<ParsedClusterBlock>` keyed by `(key, start, end)` and validated against Tier-1 `(source_ptr, source_len)`. That brought SIFT-1M Hot RAM p50 down to `0.50 ms` (`1,969 QPS` at `n_probe=64`) and GIST-960d Hot RAM p50 to `0.68–0.70 ms`.
2. Subsampled GEMM K-Means (`matrixmultiply::sgemm`): Naive scalar/rayon K-Means took minutes on 1M vectors. `v0.8` trains on deterministic subsamples `S = min(N, max(65_536, 64 * K))` using cache-tiled `512`-row `matrixmultiply::sgemm` followed by a single parallel GEMM assignment pass. SIFT-1M (`1M × 128d`) now builds in `27.9 s` and GIST-960d (`200k × 960d`) in `15.7 s`.
3. 256 KiB default NVMe chunks and v2.1 FP16 `centroids.bin`: Our chunk-size ablation (`64 / 128 / 256 KiB` on 500k SIFT-1M, [`ablations_chunk_size.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/ablations_chunk_size.json)) showed that `256 KiB` cuts Cold p50 from `515.2 ms` (`64 KiB`) / `436.4 ms` (`128 KiB`) down to `390.1 ms`, drops `get_range` call amplification from `3.14×` to `1.79×`, and shrinks NVMe chunk files from `6,956` to `4,000` at `1.00×` byte read amplification. Repurposing `centroids.bin` v2 header byte `27` as `centroid_dtype` (`1 = FP16`, default; `0 = FP32` 100% backward-compatible) shrinks SIFT-1M `centroids.bin` to `922.0 KiB` with `1.11e-16` Recall@10 delta.
4. Bounded, cancellation-safe hedged range reads (`HedgedObjectStore`): Live AWS S3 tail spikes (`p99` GETs reaching `1,974 ms`) motivated strictly immutable-key hedging (`floe_core::is_immutable_key`), firing a secondary read at `max(5 ms, 1.6 × rolling_p50)` (computed exclusively from winning `Ok` latencies) with a hard atomic CAS budget `<= 10%` extra GETs. On 100k SIFT-1M (`40 ms` RTT + 6% `250 ms` tail, [`v08_hedge_bench.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/v08_hedge_bench.json)), hedging cuts Cold p99 by `-27.3%` (`956.1 → 695.2 ms`) and Cold p50 from `695.4 → 387.6 ms` for just `5.55%` extra GETs (`0` immutability violations).
5. Pipelined 1-RTT group-commit WAL (`enable_pipelining = true`): Overlapping batch `k+1`'s speculative `put_if_not_exists` with batch `k`'s `manifest.json` CAS via `tokio::join!` (using a flush-loop-scoped manifest cache dropped on idle exit, never reusing conflicted sequences) delivers `1.95×` write throughput (`22.49 → 43.91 ops/s`, p50 `707.4 → 358.6 ms` at 40 ms RTT, [`v08_wal_bench.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/v08_wal_bench.json)) and `48.0 ops/s` on live AWS S3 with `0` conflicts and `0` lost writes.
6. Selective-load SPFresh (`doc_locator_map.bin`), `dynamic_n_probe`, and deferred-payload weighted RRF:
   - Storing a prefix-compressed + LEB128 `doc_locator_map.bin` (`FLOELOC1`) per snapshot lets SPFresh compaction load only dirty/split/merge `.pst` blocks. That cuts compaction read amplification `21.2×` (`4.66%–4.77%` of prior postings read vs. `100%` in `v0.7`) and holds WA at `6.47%`/round local (`5.41%` on live S3/R2), `0` global K-Means, `0.9500` post-update R@10, with Theorem 3 cross-branch GC reclaiming `2` expired locator maps and `94` cluster objects ([`v08_spfresh_bench.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/v08_spfresh_bench.json)).
   - Smooth power-law `dynamic_n_probe` (`s_hat^(-0.58)` below `0.25`, `s_hat^(-0.50)` for `0.25..0.75`) achieves `0.999` R@10 at `0.1%` uniform selectivity (`82.6%` clusters pruned, `3.59%` postings read) and `1.000` R@10 at `0.1%` clustered selectivity (`99.9%` pruned, `0.10%` postings read, [`ablations_filter_selectivity.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/ablations_filter_selectivity.json)).
   - Deferred-payload Weighted Hybrid RRF (`0.75` vector / `0.25` BM25) fuses on `(cluster_id, local_slot)` *before* fetching `.pst` payloads for BM25-only hits, raising BEIR FiQA R@10 from `0.4568` (unweighted) to `0.4777` (`0.3851` nDCG@10) while cutting Cold p50 from `695.8 → 649.8 ms` ([`beir_fiqa_hybrid.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/beir_fiqa_hybrid.json)).

### Real TEXMEX SIFT-1M (`1M × 128d`) and high-dimensional GIST-960d (`200k × 960d`)

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig2_sift1m_recall_latency_bytes.svg" alt="Real TEXMEX SIFT-1M Recall, BQ Oversampling, Bytes Read and Cold/Warm/Hot Latency" loading="lazy" decoding="async" />
  </div>
  <figcaption>Real TEXMEX SIFT-1M Recall, BQ Oversampling, Bytes Read and Cold/Warm/Hot Latency</figcaption>
</figure>

Complete `v0.8` multi-repeat SIFT-1M (`3` repeats, `1,000` warm/hot & `100` cold queries, `K = 2,048`, `27.9 s` build, `547.6 MiB` total) and GIST-960d (`200k × 960d`, `K = 1,024`, `15.7 s` build, `27.6×` BQ compression) results from [`paper/data/sift1m_multirepeat.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/sift1m_multirepeat.json) and [`paper/data/highdim_gist.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/highdim_gist.json) (`40 ms` synthetic RTT, `256 KiB` chunks, `0` full GETs):

| Dataset / sweep | `n_probe` | `bq_os` | Recall@10 | Cold p50 / p99 (ms) | Warm NVMe p50 (ms) | Hot RAM p50 (ms) | BQ % read | Postings % read |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| SIFT-1M (`1M × 128d` L2) | `4` | `12×` | `0.5999` | `227.6 / 264.4` | `2.30` | `0.18` (`5,133 QPS`) | `0.24%` | `0.24%` |
| SIFT-1M (`1M × 128d` L2) | `16` | `12×` | `0.8598` | `339.1 / 419.5` | `4.29` | `0.32` (`3,054 QPS`) | `0.92%` | `0.80%` |
| SIFT-1M (`1M × 128d` L2) | `32` | `12×` | `0.9284` | `440.0 / 522.9` | `6.28` | `0.41` (`2,228 QPS`) | `1.80%` | `1.26%` |
| SIFT-1M (`1M × 128d` L2) | `64` | `12×` | `0.9604` | `569.9 / 677.4` | `9.18` | `0.50` (`1,969 QPS`) | `3.52%` | `1.67%` |
| SIFT-1M (`bq_oversample`) | `64` | `8×` | `0.9345` | `536.7 / 657.4` | `8.01` | `0.52` | `3.52%` | `1.38%` |
| SIFT-1M (`bq_oversample`) | `64` | `16×` | `0.9726` | `565.5 / 700.0` | `9.94` | `0.64` (`1,525 QPS`) | `3.52%` | `1.89%` |
| GIST-960d (`200k × 960d` L2) | `32` | `12×` | `0.9420` | `742.7 / 1,047.2` | `25.54` | `0.54` | `7.11%` | `4.63%` |
| GIST-960d (`200k × 960d` L2) | `64` | `4×` | `0.9740` | `731.6 / 983.2` | `23.19` | `0.68` | `13.73%` | `3.57%` |
| GIST-960d (`200k × 960d` L2) | `64` | `12×` | `0.9800` | `958.3 / 1,357.8` | `33.89` | `0.70` | `13.73%` | `5.94%` |

### Live dual-cloud benchmarks (AWS S3 `us-east-2` and Cloudflare R2 `auto`)

Running Floe `v0.8` directly over WAN against real AWS S3 (`us-east-2`) and Cloudflare R2 (`auto`) (`500k × 128d` SIFT-1M, `K = 2,048`, `256 KiB` chunks, `62,836` live `get_range` calls per cloud, [`real_cloud_s3.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/real_cloud_s3.json), [`real_cloud_r2.json`](https://github.com/richardyliu/FloeDB/blob/main/paper/data/real_cloud_r2.json)):

| Live cloud backend (`500k` SIFT-1M) | 1-node pipelined CAS (640 ops) | 4-node uncoord. CAS (160 ops) | Query `np=16..64` cold p50 | Warm(E) p50 | Hot(E) p50 | SPFresh WA / rd |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| AWS S3 (`us-east-2`) | `47.96 ops/s` (`0` conf, `326 ms` p50) | `12.21 ops/s` (`104` conf, `0` lost) | `764.2 – 1,498.1 ms` | `2.99 – 7.18 ms` | `0.28 – 0.42 ms` | `5.41%` (`0` KM) |
| Cloudflare R2 (`auto`) | `17.22 ops/s` (`0` conf, `921 ms` p50) | `4.62 ops/s` (`156` conf, `0` lost) | `697.5 – 834.9 ms` | `2.98 – 5.05 ms` | `0.31 – 0.47 ms` | `5.41%` (`0` KM) |

The two clouds split: AWS S3 wins conditional writes by 2.79× (`48.0` vs. `17.2 ops/s`, `110.2 ms` vs. `307.8 ms` `If-Match` CAS), but Cloudflare R2 wins parallel cold query latency (`834.9 ms` vs. `1,498.1 ms` at `n_probe=64`) because S3's wider `p99` GET tail (`1,973.7 ms` vs. R2 `443.7 ms`) compounds across concurrent cluster fan-out. Once the cache is warm, both clouds reach `0.28–0.47 ms` Hot(E) (`1,767×–3,594×` faster than Cold).

### Head-to-head baselines (`hnswlib`, Qdrant, LanceDB) and `v0.8` hardening

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig6_v08_baselines_and_hardening.svg" alt="Floe v0.8 Highlights: High-Dim Baselines, Bounded Hedging, Pipelined WAL & Extreme-Selectivity Filtering" loading="lazy" decoding="async" />
  </div>
  <figcaption>Floe v0.8 Highlights: High-Dim Baselines, Bounded Hedging, Pipelined WAL & Extreme-Selectivity Filtering</figcaption>
</figure>

Benchmarked on the exact same Apple M4 Max host (`baselines_comparison.csv` & `baselines_gist.csv`, single-thread p50 at `R@10 ≈ 0.96–0.98`):

| Engine | SIFT-1M (`1M × 128d`) R@10 / p50 / Build | GIST-960d (`200k × 960d`) R@10 / p50 / Build | Dormant RAM |
| :--- | :--- | :--- | :--- |
| Floe `v0.8` (Hot RAM) | `0.9604` / `0.50 ms` / `27.9 s` (`np=64, 12x`) | `0.9800` / `0.70 ms` / `15.7 s` (`0.68 ms` at `4x`, `0.974`) | `0 MiB` (S3/R2) |
| `hnswlib` (in-process C++) | `0.9575` / `0.17 ms` / `34.9 s` (`ef=64`) | `0.9726` / `2.21 ms` / `33.0 s` (`ef=256`) | `816–836 MiB` pinned |
| Qdrant-RAM (Docker) | `0.9787` / `0.67 ms` / `36.0 s` (`ef=32`) | `0.9639` / `2.51 ms` / `26.6 s` (`ef=64`; `3.05 ms` @ `0.984`) | `1,373–1,919 MiB` pinned |
| Qdrant-mmap (Docker) | `0.9790` / `2.30 ms` / `41.0 s` (`ef=32`) | `0.9671` / `2.71 ms` / `27.8 s` (`ef=64`; `2.85 ms` @ `0.986`) | `646–776 MiB` RSS |
| LanceDB IVF-PQ | `0.9685` / `2.02 ms` / `6.5 s` (`np=64, r=10`) | `0.9567` / `4.40 ms` / `11.8 s` (`np=128, r=20`) | `232–254 MiB` RSS |
| LanceDB IVF-Flat | `0.9833` / `0.68 ms` / `4.1 s` (`np=64`) | `0.9435` / `0.99 ms` / `4.2 s` (`1.36 ms` @ `0.987`) | `725–971 MiB` RSS |

On `960d` GIST embeddings, which are closer to modern `768d–1536d` LLM embeddings than `128d` SIFT, Floe's 1-bit RaBitQ SIMD filtering (`27.6×` compression) + parsed Tier-1 RAM cache beats `hnswlib` by `3.2×` (`0.70 ms` vs. `2.21 ms`), Qdrant-RAM by `3.6×–4.4×`, and LanceDB IVF-PQ by `6.3×`, while building `2.1×` faster than `hnswlib` and holding `0 MiB` of DRAM when a tenant sleeps.

### Cloud infrastructure cost (10M / 100M / 1B × 768d vectors)

Using our measured `768d` 1-bit RaBitQ footprint (`21.90×` total compression → `~140.3 B/vec`) and measured cold S3 GET counts (`19` GETs/cold query from `step6_final.json`), [`build_cloud_cost_model`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-bench/src/step6.rs#L1167-L1235) compares three architectures at 10M queries/month across 10M, 100M, and 1B × 768d vectors:

- RAM-resident HNSW: `1.5×` raw FP32 bytes pinned in cloud DRAM at `$7.50/GB-mo`.
- Floe S3 serverless: `1.30×` raw FP32 object storage (FP32 postings + BQ + BM25/attrs) at AWS S3 `$0.023/GB-mo` + `$0.0004 / 1,000 GETs` across all 10M queries/month (`190M` GETs/mo = `$76.00/mo` fixed request component).
- Floe R2 + NVMe + BQ hot cache: backing storage on Cloudflare R2 (`$0.015/GB-mo`, `$0` egress) + 100% of 1-bit BQ codes pinned in RAM (`21.90×` smaller than FP32 at `$7.50/GB-mo`) + 20% hot postings cached on NVMe (`$0.35/GB-mo`).

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig5_cloud_cost_comparison.svg" alt="Monthly Cloud Infrastructure Cost Comparison at 10M, 100M, and 1B Vectors" loading="lazy" decoding="async" />
  </div>
  <figcaption>Monthly Cloud Infrastructure Cost Comparison at 10M, 100M, and 1B Vectors</figcaption>
</figure>

| Scale (`768d`, `10M` Q/mo) | HNSW RAM (GiB) | Floe BQ RAM (GiB) | Floe object storage (GiB) | HNSW RAM cluster (`$/mo`) | Floe S3 serverless (`$/mo`) | Floe R2 + NVMe/BQ (`$/mo`) | Savings (serverless / cached) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10M (`28.6 GiB` FP32) | `42.9` | `1.3` | `37.2` | `$321.87` | `$76.86` | `$12.96` | 76.1% / 96.0% |
| 100M (`286.1 GiB` FP32) | `429.2` | `13.1` | `371.9` | `$3,218.65` | `$84.55` | `$129.59` | 97.4% / 96.0% |
| 1B (`2,861.0 GiB` FP32) | `4,291.5` | `130.6` | `3,719.3` | `$32,186.51` | `$161.54` | `$1,295.95` | 99.5% / 96.0% |

The cheaper option flips between 10M and 100M: at 10M vectors, S3 GET request fees (`$76.00/mo`) dominate the `$0.86/mo` S3 storage bill, making R2 + local NVMe/BQ cheaper (`$12.96/mo`) *and* faster. From 100M to 1B vectors, cold serverless S3 scales almost flat (`$84.55 → $161.54/mo`, 99.5% cheaper than HNSW), while keeping all 1B vectors warm in R2 + 20% NVMe + 1-bit BQ RAM costs `$1,295.95/mo` (96.0% cheaper than `$32,186.51/mo`). *(These are raw storage, memory, and GET unit costs. Compute instances for query/indexing and multi-AZ redundancy are left out of all three.)*

---

<h2 id="http-mcp">10. Making Floe usable: HTTP REST and an MCP server with pluggable embedders</h2>

A search engine that only runs inside `cargo bench` isn't a tool. `floe-server` ([`crates/floe-server/`](https://github.com/richardyliu/FloeDB/tree/main/crates/floe-server/)) exposes two production interfaces sharing the exact same `AppState` and tiered cache:

1. Self-hosted HTTP REST + Prometheus `/metrics` (`--mode http`): Axum JSON endpoints (`/health`, `/metrics`, `/v1/namespaces/{ns}/{upsert,delete,query,branch,index,stats}`, `DELETE /v1/namespaces/{ns}`) plus a ready-to-run [`docker-compose.yml`](https://github.com/richardyliu/FloeDB/blob/main/docker-compose.yml) launching MinIO + bucket init + a 2-node Floe cluster with independent NVMe volumes.
2. Stdio MCP server for coding agents (`--mode mcp`): Speaks JSON-RPC 2.0 over stdin/stdout with four tools (`index_directory`, `search_codebase`, `create_branch`, `delete_branch`), chunking source files into 60-line overlapping windows (10-line overlap) and combining semantic vector search + BM25 + path/language filtering.

In `v0.7`, we replaced the hardcoded `128d` feature-hash embedder with an async `Embedder` trait ([`crates/floe-server/src/embed.rs`](https://github.com/richardyliu/FloeDB/blob/main/crates/floe-server/src/embed.rs#L22-L32)) supporting three built-in providers:
- `--embed-provider ollama`: Free, local, private embeddings via Ollama's native `/api/embed` batch endpoint (e.g., `nomic-embed-text`, `768d`).
- `--embed-provider openai-compat`: Any OpenAI `/v1/embeddings`-compatible API (OpenAI, Voyage, vLLM, Fireworks) with bounded batch concurrency, response `index` sorting, and exponential retry honoring HTTP `Retry-After` on 429/5xx.
- `--embed-provider hash`: Zero-dependency deterministic offline fallback (`128d`).

New namespaces automatically inherit `embedder.dim()` into `manifest.json` and reject mismatched embedder dimensions with `FloeError::SchemaMismatch`. Paired with `10.9 ms` zero-copy `create_branch`, a coding agent can mirror a Git branch (`git checkout -b feat/refactor` → `create_branch("repo_main", "repo_feat")`), index only modified files into the child namespace, run hybrid semantic+BM25 code search in isolation, and delete the branch on merge with zero impact on `repo_main`.

---

<h2 id="critique">11. Production gaps: what <code>v0.8</code> closed and what remains for planetary cloud scale</h2>

Building Floe from scratch showed us where the easy 80% ends and the hard production database work begins. In `v0.8`, we closed two of our biggest `v0.7` gaps: SPFresh compaction read amplification (now `21.2×` lower via `doc_locator_map.bin`) and cloud tail latency (`-27.3%` Cold p99 via `HedgedObjectStore`). We also added sub-millisecond parsed Tier-1 caching and pipelined 1-RTT WAL commits. Four gaps still separate Floe `v0.8` from a planetary-scale commercial SaaS service:

### 1. Vector-centric cluster storage vs. full columnar SoA and vectorized analytics
Floe's `ClusterBlock` is SoA for vectors, IDs, and `wal_seqs`, but stores document attributes as packed JSON blobs (`payload_blob`) alongside a separate `attrs.bin` index. That works well for key-value filters and `top_k` payload materialization, but it cannot execute vectorized `GROUP BY` aggregations, `COUNT(*)`, regex/prefix scans, or columnar projections without deserializing JSON. Moving to full columnar attribute blocks (dictionary/RLE/bit-packed encodings per column) is a prerequisite for analytical hybrid search.

### 2. Incremental BM25 and attribute compaction beyond vector-only workloads
`doc_locator_map.bin` solved selective `.pst` loading for vector SPFresh compaction (`4.66%–4.77%` prior postings read), eliminating full cluster reloads on pure-vector namespaces. However, namespaces with heavy FTS (`bm25_*.bin`) and attribute indexes (`attrs.bin`) still rebuild those global sidecar files per compaction; supporting 50M+ hybrid documents per namespace requires LSM-style segmented BM25 and per-cluster incremental attribute files.

### 3. Single-level flat `centroids.bin` and the single-index namespace ceiling (~10M to 20M vectors)
v2.1 FP16 centroids halved `centroids.bin` (`922 KiB` for `1M × 128d`, `K = 2,048`), pushing the single-level ceiling higher. Still, at `100M × 768d` (`K = 65,536`), a flat FP16 `centroids.bin` reaches `~105 MB`, which is too large for Wave-1 cold starts. Supporting 100M to 1B vectors inside a *single* namespace requires hierarchical 2-level centroids plus internal horizontal sharding across multiple independent index partitions per namespace.

### 4. Dynamic control plane, `io_uring`/KMS, and deterministic simulation testing
`RendezvousRouter` assumes a static node list with local `/health` probes, and `GroupCommitWalWriter` coalesces batches within a single process. Production multi-tenant deployments add dynamic ring rebalancing with graceful cache handoff, per-tenant RAM/NVMe cache quotas, Linux `io_uring` + `O_DIRECT` for the NVMe chunk cache, per-tenant KMS envelope encryption, and FoundationDB/TigerBeetle-style deterministic simulation testing (DST) across thousands of seeded fault schedules.

---

<h2 id="reproduce">12. Appendix: reproducing every number</h2>

Every benchmark table and chart in this post is backed by archived raw JSON/CSV artifacts in [`paper/data/`](https://github.com/richardyliu/FloeDB/tree/main/paper/data/) and [`docs/bench_data/`](https://github.com/richardyliu/FloeDB/tree/main/docs/bench_data/) and reproducible from the repository.

### Baseline measurement environment
- Hardware: Apple M4 Max (14-core ARM64, NEON SIMD), 36 GiB Unified Memory, Apple NVMe SSD
- Cloud backends: live AWS S3 (`us-east-2`) and live Cloudflare R2 (`auto`)
- Simulated cloud latency: `LocalFsObjectStore` wrapped in `InstrumentedObjectStore` (`40 ms` base RTT, `256 KiB` default NVMe cache chunks)
- Codebase (`v0.8`): `70,033` lines of Rust (`61,032` src + `9,001` integration tests) across 12 crates (`80` `.rs` files)

### Exact reproduction commands

```bash
# 1. Verify formatting, lints (zero warnings), and full release test suite
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --workspace --release

# 2. Download SHA-256-verified TEXMEX SIFT-1M and run the v0.8 benchmark suite
cargo run --release -p floe-bench -- dataset fetch-sift1m
cargo run --release -p floe-bench -- sift1m-multirepeat --output-dir paper/data
cargo run --release -p floe-bench -- v08-hedge-bench --output-dir paper/data
cargo run --release -p floe-bench -- v08-wal-bench --output-dir paper/data
cargo run --release -p floe-bench -- v08-spfresh-bench --output-dir paper/data
cargo run --release -p floe-bench -- ablation-chunk --output-dir paper/data
cargo run --release -p floe-bench -- ablation-filter --output-dir paper/data
cargo run --release -p floe-bench -- ablation-quant --output-dir paper/data
cargo run --release -p floe-bench -- beir-hybrid --output-dir paper/data

# 3. Reproduce external baseline comparisons (hnswlib, Qdrant, LanceDB)
python3 paper/baselines/run_baselines.py --output-dir paper/data
```
