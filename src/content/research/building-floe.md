---
title: "Building Floe: A 48.6k-LOC Object-Storage-Native Hybrid Search Engine in Rust"
author: "Richard Liu"
date: "2026-12-06"
summary: "How we built a zero-consensus vector, BM25, and metadata-filtered search engine from scratch on S3/R2 conditional writes—what worked, what broke on real SIFT-1M data, and the five gaps that still separate it from a production-scale multi-tenant cloud search service."
repo: "https://github.com/richardyliu/Floe"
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
    label: "SIFT-1M & Cost"
  - id: "http-mcp"
    label: "REST & MCP"
  - id: "critique"
    label: "Production Gaps"
  - id: "reproduce"
    label: "Reproduce"
---

<h2 id="economic-paradox">1. The Economic Paradox of Multi-Tenant AI Search</h2>

Every multi-tenant AI search workload—coding-agent workspaces, RAG SaaS apps, personal knowledge bases, support ticket archives—follows a punishing power law. You might host 500,000 namespaces totaling a billion vectors, yet **fewer than 1% of those namespaces receive a single query in any given minute**.

Traditional RAM-resident graph vector databases (HNSW) break down financially on this workload shape for two coupled reasons:

1. **You pay DRAM prices for sleeping data.** Holding 1 billion 768-dimensional FP32 vectors plus `M=16..32` HNSW adjacency lists (`~1.5×` raw vector size) consumes **4,291.5 GiB of RAM**. At `$7.50/GB-mo` (roughly AWS `r7i` memory-optimized pricing), you spend **`$32,186.51/month`** just to keep idle graphs warm in DRAM—before HA replicas, cross-AZ traffic, or query compute.
2. **HNSW is hostile to object-storage physics.** You cannot simply page an HNSW graph off AWS S3 or Cloudflare R2 on demand. Greedy beam search performs 20–50 sequential, data-dependent pointer hops. Over DRAM, a pointer hop costs 80 nanoseconds. Over S3 at 40 ms per RTT, 30 sequential hops stall for **1.2 seconds** before returning a single neighbor.

Meanwhile, modern cloud object storage quietly handed database engineers two primitives that obsolete distributed consensus middleware (Raft, Paxos, ZooKeeper, etcd, Kafka) for single-tenant-per-namespace engines:

- **Strong read-after-write consistency** on GET/LIST.
- **Conditional atomic Compare-and-Swap (CAS) PUTs** (`If-None-Match: *` and `If-Match: <etag>`).

**Floe** (`floe`) is a 48,661-LOC, from-scratch Rust search engine (`v0.1-wal` through `v0.7-production-hardening`) built directly on those two primitives. There is no Raft, no Kafka, and no wrapped search engine anywhere in `Cargo.lock` (`hnsw`, `usearch`, `tantivy`, `lancedb`, `faiss`, `qdrant`, and `sqlite-vec` are all absent). Cold namespaces rest in S3, Cloudflare R2, MinIO, or local disk for pennies per gigabyte; active namespaces inflate on demand through a **3-tier elastic cache** (RAM LRU → 128 KiB NVMe chunk cache → Object Storage) using bounded HTTP `Range` reads.

### The 30-Second Summary (TL;DR)

If you are not a database engineer, here is the entire idea in three sentences:

- **The problem:** Most AI search databases keep *every* customer's data loaded in expensive server memory (RAM) 24/7—even though 99% of workspaces, codebases, or knowledge bases are sitting idle at any given second.
- **How Floe flips it:** Floe stores all data cheaply in ordinary cloud file buckets (like AWS S3 or Cloudflare R2, costing pennies per gigabyte) with no complex cluster-coordination software. When someone searches, Floe downloads **only the 1–2% slice of the file it actually needs**, caches that slice on fast local SSD and memory so follow-up searches feel instant (~4–12 milliseconds), and lets it cool back down when the user leaves.
- **What else it does:** It combines AI meaning search (vectors), exact keyword search (like `Ctrl+F` ranked by relevance), metadata filtering (like "only files from user X"), and instant zero-copy "branches" (like `git branch` for your search index)—all built from scratch in Rust.

Here are the headline results measured on an **Apple M4 Max** (`rustc 1.100.1`), simulating realistic **`40 ms` cloud storage network latency** so local tests cannot cheat (raw data archived in [`docs/bench_data/`](https://github.com/richardyliu/Floe/tree/main/docs/bench_data/)):

| What It Means in Plain English | Verified Measured Result | Technical Detail & Raw Data |
| :--- | :--- | :--- |
| **Up to 96%–99.5% cheaper cloud bills** | Storing 1 billion AI embeddings drops from **`$32,187/mo`** (always-on RAM) to **`$161.54/mo`** (cold serverless S3) or **`$1,295.95/mo`** (warm SSD + compressed RAM) | 768d vectors, 10M queries/mo ([`step6_final.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/step6_final.json)) |
| **Cold-to-instant speedups (91× faster)** | First wake-up from cold cloud storage takes **`405 ms`**; repeat queries drop to **`11.6 ms`** on local SSD and **`4.44 ms`** in memory | 500k vectors, 40 ms simulated S3 RTT ([`step3_pufferfish.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/step3_pufferfish.json)) |
| **Real-world search accuracy (not toy data)** | Finds **95.4%–98.1%** of the exact top-10 matches across **1,000,000 real images** while downloading only **1.2%–1.7%** of the dataset | TEXMEX SIFT-1M (`1M × 128d` L2), `0` full-file downloads ([`v07_real_bench.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/v07_real_bench.json)) |
| **51× less network traffic & ~20× smaller memory** | Compressing vectors down to 1 bit per dimension shrinks memory **18×–22×**; fetching only relevant slices cut cold reads from **`14.02 MB → 274.8 KB`** and sped up warm SSD queries **3.7×** (`39.4 → 10.6 ms`) | 1-bit RaBitQ + hand-written CPU SIMD (`4.4×–9.8×` faster) ([`v07_bq_comparison.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/v07_bq_comparison.json), [`step4_bq_simd.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/step4_bq_simd.json)) |
| **Fast updates without rebuilding everything** | Adding/deleting data rewrites only **`5.5%`** of the index per update (**18.3× less write traffic** than monolithic files), reusing **97.5%** of unchanged data untouched | Cluster-sharded SPFresh on 200k SIFT-1M, `0` full rebuilds ([`v07_spfresh_wa.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/v07_spfresh_wa.json)) |
| **No lost writes under heavy concurrency** | **64 simultaneous writers** commit **`2,177 writes/sec`** by batching requests (`48×` fewer cloud writes) with **`0` lost writes** and zero coordination servers | Group-commit WAL + S3 conditional CAS ([`step1_wal.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/step1_wal.json)) |
| **Immune to sudden traffic spikes** | **50 users searching the same cold workspace simultaneously** trigger only **`1×`** the cloud download—not `50×` (`2,793` duplicate reads merged) | Per-chunk Singleflight deduplication ([`step3_pufferfish.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/step3_pufferfish.json)) |
| **Exact keyword + strict filter search** | Keyword ranking matches exact textbook math (`0.00e0` error) reading **`1.48%`** of data; strict **1% filters** keep **100%** accuracy while skipping 221 irrelevant groups | BM25 Block-Max WAND + Roaring Bitmaps ([`step5_hybrid.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/step5_hybrid.json)) |
| **Instant `git branch` for a 1M-doc index** | Forking a 1,000,000-document workspace takes **`10.9 ms`** and copies **`0 bytes`** of data (`635 B` pointer file), with crash-safe background cleanup | Copy-on-Write branching + fail-closed GC ([`step6_final.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/step6_final.json), [`v07_real_bench.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/v07_real_bench.json)) |

*From Section 2 onward, this post dives deep into the systems engineering: exact byte layouts, Rust SIMD code, cloud network physics, real bugs we hit, and the honest gaps still separating Floe from production commercial systems.*

---

<h2 id="architecture">2. Architecture at a Glance: Object Storage as Source of Truth</h2>

Floe separates **durable state** (an S3/R2/MinIO bucket) from **disposable, stateless compute** (query/write nodes + background indexers). Every byte of committed state—manifests, write-ahead logs, vector centroids, quantized binary codes, cluster-aligned posting blocks, BM25 inverted lists, and Roaring Bitmap attribute indexes—lives in object storage.

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig0_architecture_overview.svg" alt="Floe Architecture: Object Storage as Single Source of Truth" loading="eager" decoding="async" />
  </div>
  <figcaption>Floe Architecture: Object Storage as Single Source of Truth</figcaption>
</figure>

### Workspace Layout (12 Crates, 48,661 Rust LOC)

Before writing implementation code, we froze three contract specifications—[`spec_storage_format.md`](https://github.com/richardyliu/Floe/blob/main/docs/spec_storage_format.md), [`spec_traits.md`](https://github.com/richardyliu/Floe/blob/main/docs/spec_traits.md), and [`spec_invariants.md`](https://github.com/richardyliu/Floe/blob/main/docs/spec_invariants.md)—and split the workspace into 12 focused crates:

| Crate | LOC | Responsibility |
| :--- | ---: | :--- |
| `floe-core` | 1,240 | Domain types, schema, filter AST, slicing-by-8 Castagnoli CRC-32C, wire framing (`v1` & `v2`), WAL codec |
| `floe-storage` | 1,265 | `ObjectStore` trait, `InMemoryObjectStore`, lock-striped `LocalFsObjectStore`, `RemoteObjectStore` (`object_store 0.14`), `InstrumentedObjectStore` |
| `floe-wal` | 3,099 | `ObjectStoreManifestStore`, `GroupCommitWalWriter`, `WalReader`, <em>O</em>(1) CoW branching, fail-closed cross-branch `gc_sweep` |
| `floe-cache` | 1,295 | `TieredCacheObjectStore`, `ByteBoundedLru`, `NvmeChunkStore` (CRC-32C trailers + atomic rename), `watch`-based Singleflight |
| `floe-index-vec` | 9,156 | K-Means++, SoA binary codecs (`v1`/`v2`), RaBitQ 1-bit BQ + 4-bit query planes, ARM64 NEON / x86_64 AVX2 SIMD kernels, SPFresh split/merge |
| `floe-index-fts` | 2,911 | Deterministic tokenizer, Robertson/Lucene BM25 (`k1=1.2, b=0.75`), 128-doc LEB128 blocks, Block-Max WAND range-read executor |
| `floe-filter` | 3,010 | `attrs.bin` Wave-1 numeric/bool/`StringBloom256` summaries, Wave-2 Roaring Bitmaps + columnar arrays, tri-state evaluator |
| `floe-indexer` | 2,062 | Async `BackgroundIndexer`, WAL compaction, incremental SPFresh publisher, CAS manifest flip with concurrent WAL preservation |
| `floe-query` | 4,115 | 3-wave query planner, strong WAL+tombstone merger, filtered dynamic `n_probe`, RRF (`k=60`) and weighted hybrid fusion |
| `floe-router` | 838 | Stateless 64-bit Rendezvous (HRW) router, active `/health` probes, immediate 5xx/transport failover |
| `floe-server` | 3,311 | Axum HTTP REST API, Prometheus `/metrics`, stdio MCP server, pluggable `Embedder` (`hash`, `ollama`, `openai-compat`) |
| `floe-bench` | 16,359 | End-to-end benchmarks (`step1`–`step6`, `v07-real-bench`), TEXMEX SIFT-1M loader, black-box adversarial gate tests |

### Why We Built `InstrumentedObjectStore` and 10 Hard Invariants

Local NVMe tests lie constantly about object-storage engines. On a laptop SSD, accidentally downloading a 55 MB `postings.bin` file takes 12 ms—so your unit tests pass while your production S3 bill explodes and cold p99 hits 3 seconds.

To eliminate that blind spot, we wrote **`InstrumentedObjectStore<S>`** ([`crates/floe-storage/src/instrumented.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-storage/src/instrumented.rs#L42-L230)) on day one and enforced **10 non-negotiable architectural invariants** inside automated black-box QA gates:

1. **Strict Object Immutability:** `InstrumentedObjectStore` intercepts every `put()` and `put_if_match()`. Any overwrite attempt against `*/wal/*`, `*/indexes/*`, or `*/clusters/*` increments `immutability_violations` and fails the call immediately. Because data objects never mutate, caches never need data invalidation.
2. **Atomic CAS-Only Coordination:** Zero Raft/ZooKeeper/Kafka. Only `manifest.json` mutates, exclusively via `put_if_not_exists` / `put_if_match` with monotonic `generation` increments.
3. **Bounded RTTs & Zero Full-File Index Downloads:** Every local benchmark injects **`40 ms` synthetic RTT** per underlying object-store call and asserts `bq_full_get_count == 0`, `postings_full_get_count == 0`, `< 5%` BQ/postings bytes transferred per cold query, and `≤ 3` index RTT waves (`≤ 4` including `Strong` manifest).
4. **Strong Read-After-Write Consistency:** Once `upsert` or `delete` returns `Ok(seq)`, every `ConsistencyLevel::Strong` query reflects all mutations up to at least `seq` by merging `active_index` with all unindexed WAL segments (`wal_seq > indexed_wal_seq`).
5. **First-Principles Rust:** Zero external search/vector engine crates.
6. **Singleflight Coalescing:** <em>N</em> concurrent cold misses on the same `(key, chunk)` trigger exactly `1×` underlying object-storage fetch.
7. **Incremental Maintenance & Bounded Write Amplification:** `global_kmeans_runs == 0` on incremental updates and `< 10%` write amplification per round on localized 1–2% mutations.
8. **Zero-Copy Branching & Safe Shared-Cluster GC:** <em>O</em>(1) CoW branching with `0 B` copied, plus fail-closed cross-branch GC honoring `retention_ttl`.
9. **Zero-Panic Hot Path & Checksummed Persistence:** No `unwrap()`/`expect()` on request paths; every persisted file and block carries Magic bytes, format version, and Castagnoli CRC-32C verified on read.
10. **Mandatory Honest Benchmarking:** Every milestone writes raw CSV/JSON outputs to `docs/bench_data/` and logs failures alongside wins.

---

<h2 id="wal-durability">3. Consensus-Free Durability (<code>v0.1-wal</code>): CAS Manifest + Group-Commit WAL</h2>

### Object Layout and Conditional CAS Commits

Every namespace lives under `namespaces/<namespace_id>/`. Exactly one object—`manifest.json`—is mutable. It holds `generation` (monotonic `u64`), `latest_wal_seq`, `indexed_wal_seq`, the namespace `schema`, an optional `active_index` pointer, `parent_branch` metadata, the list of unindexed `wal_files`, and `retained_indexes`/`retained_wals` awaiting GC TTL expiry.

In [`crates/floe-storage/src/remote.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-storage/src/remote.rs#L126-L170), Floe maps its conditional writes directly onto `object_store 0.14` primitives—which translate cleanly to S3/R2/MinIO `If-None-Match: *` and `If-Match: <etag>`:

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

### Two Subtle Bugs Caught in Step 1

Before we even built an index, two real bugs surfaced during Step 1 review and chaos testing:

1. **`crc32fast` is IEEE CRC-32, not Castagnoli CRC-32C.** Our wire spec mandated Castagnoli CRC-32C (`0x82F63B78`, matching NVMe/S3/RocksDB hardware checksums), but `crc32fast` computes IEEE CRC-32 (`0xEDB88320`). We replaced it with a pure-Rust slicing-by-8 Castagnoli implementation in [`crates/floe-core/src/codec/crc32c.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-core/src/codec/crc32c.rs) verified against the RFC 3720 test vector (`crc32c(b"123456789") == 0xE306_9283`).
2. **Orphaned WAL segment overwrite races.** Suppose two writers observe `latest_wal_seq = N` and race to write `wal/<N+1>.wal`. If writer A writes `wal/<N+1>.wal` and crashes before updating `manifest.json`, and writer B blindly issues an unconditional `put()` to `wal/<N+1>.wal`, it silently overwrites an immutable key—violating Invariant 1. In [`crates/floe-wal/src/writer.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-wal/src/writer.rs#L296-L320), every WAL segment is written strictly with `put_if_not_exists`; on `PreconditionFailed`, the writer advances `min_next_seq = candidate_seq.saturating_add(1)` and retries at `manifest.latest_wal_seq.saturating_add(1).max(min_next_seq)`. Orphaned `.wal` files are left untouched and reaped safely after `retention_ttl` by `gc_sweep`.

### Why Group Commit Matters: 29.5× Throughput Difference

Issuing one S3 `PUT` per client write is a disaster: at 40 ms RTT you cap out at 25 writes/s per namespace, pay `$0.005` per 1,000 PUTs, and drown in `manifest.json` CAS retries under concurrency.

`GroupCommitWalWriter` ([`crates/floe-wal/src/writer.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-wal/src/writer.rs#L213-L253)) attaches a per-namespace `NamespaceBatcher` that coalesces concurrent `append_batch` callers for a `2 ms` window (up to `max_batch_ops = 4096`), serializes them into a single `FLOEWAL1` binary segment (with per-record `record_crc32c` and trailing file CRC-32C footer), writes it via `put_if_not_exists`, commits `manifest.json` via `put_if_match`, and fans out the committed `WalSeq` to every waiting caller over a `tokio::sync::oneshot` channel.

We benchmarked **64 concurrent writers issuing 10,000 mixed operations** (6,558 upserts, 2,286 overwrites, 1,156 deletes → 5,402 live docs) on `LocalFsObjectStore` with `sync_all()` per write (`docs/bench_data/step1_wal.json`):

| Mode (64 Writers, 10,000 Mixed Ops) | Throughput | WAL Segments | Batch Amp | CAS PUTs | CAS Conflicts | p50 / p95 / p99 Latency | Lost Writes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **1-Node Group Commit** | **`2,177.42 ops/s`** | `208` | **`48.08×`** | `416` | **`0`** | `23.25 / 48.39 / 54.29 ms` | **`0`** |
| **8-Node Uncoordinated CAS** | `73.92 ops/s` | `1,609` | `6.22×` | `12,807` | `9,396` | `444.01 / 2,988.10 / 5,441.98 ms` | **`0`** |

Both modes matched the exact in-memory `HashMap` oracle (`5,402 / 5,402` live docs, `0` immutability violations), proving CAS correctness even under pathological contention. More importantly, that **29.5× throughput gap** (`2,177.4` vs. `73.9 ops/s`) empirically proved why write-heavy namespaces need consistent-hashing affinity routing (`floe-router`) to funnel writers onto a single group-commit leader while keeping uncoordinated failover safe.

### Strong Read-After-Write Consistency & Tombstone Starvation

Every `ConsistencyLevel::Strong` query fetches `manifest.json` directly from object storage (bypassing RAM/NVMe caches), then executes index search and unindexed WAL tail loading (`seq > manifest.indexed_wal_seq`) concurrently via `tokio::join!`. During merge, WAL mutations win strictly by monotonic `wal_seq`: newer upserts override older indexed vectors, and `DeleteTombstone` entries suppress deleted IDs from the index.

One subtle edge case bit us immediately when we added IVF indexing in Step 2: **tombstone starvation**. If the user asks for `top_k = 10` and the unindexed WAL tail deletes or moves 4 of the index's top 10 documents, querying the index for `top_k = 10` leaves only 6 results after merge. Because `manifest.wal_files` already records `op_count` for every unindexed WAL segment, `FloeQueryEngine` computes `unindexed_wal_ops` in memory and oversamples the index query to `req.top_k + unindexed_wal_ops.min(1000)`—eliminating tombstone starvation with **zero extra RTTs**.

---

<h2 id="binary-layouts">4. Designing Binary Layouts for Object-Storage Physics (<code>v0.2-ivf</code>)</h2>

In Step 1, scanning 10 WAL files brute-force over just 10,000 `128d` vectors at 40 ms synthetic RTT took **`135.94 ms` p50** and transferred **5.52 MB (100% of the corpus)** per query. To scale to 1M+ vectors over object storage, the index must minimize **sequential RTT waves** and transfer only a tiny slice of the dataset per query.

Centroid-based IVF (Inverted File) maps naturally onto HTTP `Range` requests:
- Partition the vector space into <em>K</em> clusters (initially via seeded K-Means++ + `rayon`-parallel Lloyd iterations in [`crates/floe-index-vec/src/kmeans.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-index-vec/src/kmeans.rs)).
- Pack all <em>K</em> centroids and an exact byte-range directory into a single compact `centroids.bin` file fetched in Wave 1.
- Store every cluster's documents in a contiguous, self-contained **Struct-of-Arrays (SoA)** block so any probed cluster can be fetched in a single parallel `get_range` call.

### Exact Wire Layouts: `centroids.bin` (`v1` → `v2`) and `postings.bin` / `*.pst`

Every binary file in Floe uses strict little-endian encoding, a 16-byte `CommonHeader` (`[magic: 8B][format_version: u32][header_len: u32]`), and a trailing 4-byte Castagnoli CRC-32C footer (`crates/floe-core/src/codec/framing.rs`).

`centroids.bin` evolved from `v1` (28-byte header, 40-byte directory entries pointing into monolithic `postings.bin`/`bq_codes.bin`) to **`v2` (`format_version = 2`, 44-byte header, 56-byte directory entries + packed UTF-8 key table)** so Range-Read BQ and Cluster-Sharded SPFresh require **0 extra metadata fetches**:

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig_layout_centroids_v2.svg" alt="Binary Wire Layout: centroids.bin v2" loading="lazy" decoding="async" />
  </div>
  <figcaption>Binary Wire Layout: centroids.bin v2</figcaption>
</figure>

Each cluster postings block—either sliced out of monolithic `postings.bin` (`v1`) or stored at offset `16` inside an immutable single-cluster `<cluster_ulid>.pst` (`v2`, magic `FLOEPST1`)—is a **self-verifying SoA block** whose vector matrix is padded to a 64-byte boundary (`pad = (64 - (24 + 12 * doc_count) % 64) % 64`):

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig_layout_cluster_block.svg" alt="Binary Wire Layout: Sharded .pst and 64B-Aligned SoA ClusterBlock" loading="lazy" decoding="async" />
  </div>
  <figcaption>Binary Wire Layout: Sharded .pst and 64B-Aligned SoA ClusterBlock</figcaption>
</figure>

### Zero-Copy Alignment-Safe Decoding & Parallel Range Reads

One subtle systems trap with Rust `bytes::Bytes`: even if you pad `vectors` to a 64-byte offset *inside* a cluster block, the heap buffer returned by `get_range` or reassembled across 128 KiB cache chunks is **not guaranteed to start on a 4-byte boundary**. Blindly casting `&[u8]` to `&[f32]` via `from_raw_parts` is undefined behavior.

In [`crates/floe-index-vec/src/format.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-index-vec/src/format.rs#L1380-L1452), `ClusterBlockSlice::score_top_k` checks alignment safely at runtime via `slice::align_to::<f32>()`, uses the SIMD zero-copy path whenever aligned, falls back to stack-buffer `f32::from_le_bytes` copying otherwise, and maintains a bounded `top_k` min-heap so `doc_id` UTF-8 strings and JSON payloads are **never parsed for losing candidates**:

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

On the network side, [`crates/floe-index-vec/src/reader.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-index-vec/src/reader.rs#L479-L497) resolves each probed cluster's object key (`*.pst` or `postings.bin`) and byte range from `centroids.bin`, then fans out all range reads concurrently in a single RTT wave via `futures::future::try_join_all`.

On our initial Step 2 benchmark (`100,000 × 128d` Cosine, `K = 781`, `40 ms` synthetic RTT, [`docs/bench_data/step2_ivf_curve.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/step2_ivf_curve.json)), cold queries stayed glued right around `3 × 40 ms = 120 ms` + local compute while reading a tiny fraction of the 55.48 MB `postings.bin`:

| `n_probe` | Cold p50 (ms) | Cold p99 (ms) | Obj-Store RTTs | `get_range` Calls | `postings.bin` Read |
| ---: | ---: | ---: | ---: | ---: | ---: |
| `4` | `129.34` | `222.87` | `3.00` (`2` index) | `4.0` | `0.538%` (`298.5 KB` pst / `733.8 KB` total) |
| `8` | `131.06` | `135.32` | `3.00` (`2` index) | `8.0` | `1.061%` (`588.7 KB` pst / `1.02 MB` total) |
| `16` | `132.60` | `141.31` | `3.00` (`2` index) | `16.0` | **`2.110%`** (`1.17 MB` pst / `1.61 MB` total) |
| `32` | `135.62` | `245.53` | `3.00` (`2` index) | `32.0` | `4.158%` (`2.31 MB` pst / `2.74 MB` total) |

*(Hold off on celebrating Step 2's `1.0000` recall—Chapter 9 explains why that synthetic distribution was lying to us and what happened when we pointed Floe at real TEXMEX SIFT-1M.)*

---

<h2 id="elastic-cache">5. The 3-Tier Elastic Cache & Singleflight (<code>v0.3-cache</code>)</h2>

Cold S3 queries take 130–500 ms. That is acceptable for a first wake-up after a namespace has slept for three weeks, but unacceptable for an interactive agent or SaaS user issuing 20 follow-up queries in a row.

Because Invariant 1 guarantees that every WAL segment, index file, and cluster block is **immutable forever**, caching becomes radically simpler than in a traditional B-tree database: **there is no cache invalidation protocol for data blocks**. New commits point `manifest.json` at new immutable ULIDs; old cached blocks simply age out of LRU.

### Three-Tier Architecture (`floe-cache` + `floe-router`)

`TieredCacheObjectStore<S>` ([`crates/floe-cache/src/tiered.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-cache/src/tiered.rs#L82-L326)) wraps any `ObjectStore` transparently behind three tiers:

1. **Tier 1 — RAM `ByteBoundedLru`** ([`crates/floe-cache/src/lru.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-cache/src/lru.rs)): Byte-capacity-bounded concurrent LRU holding hot `centroids.bin`, BQ blocks, and recently scanned cluster chunks.
2. **Tier 2 — Local NVMe Chunk Cache (`NvmeChunkStore`)** ([`crates/floe-cache/src/nvme.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-cache/src/nvme.rs)): Splits range reads along aligned `128 KiB` boundaries (`split_range`) and stores each chunk in a flat 128-bit FNV-1a-hashed `.chunk` file prefixed with magic `FCK1` + key/bounds metadata and suffixed with a Castagnoli CRC-32C trailer. Writes use temp-file + `sync_data` + atomic `rename`; corrupt or truncated chunks on disk are deleted and treated as clean cache misses (auto-healing from S3).
3. **Tier 3 — Object Storage + Cancellation-Safe Singleflight:** On a RAM+NVMe miss, callers race on a `DashMap<CacheKey, Arc<InFlightSlot>>` holding a `tokio::sync::watch::Sender`. One leader fetches from S3, populates NVMe and RAM, removes the slot, and broadcasts the `Bytes` to all waiting followers. A RAII `SingleflightLeaderGuard` implements `Drop` so if the leader task is cancelled mid-flight (e.g., client HTTP disconnect), the entry is immediately removed and followers receive an error instead of hanging forever.

To maximize cache hit rates across multiple stateless query nodes, `RendezvousRouter` ([`crates/floe-router/src/rendezvous.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-router/src/rendezvous.rs#L54-L127)) hashes `(node_id, namespace_id)` with FNV-1a + SplitMix64 avalanche mixing (Highest Random Weight). Every request for `namespace_id` lands on the same warm node; if that node dies or returns `5xx`, the router immediately fails over to the next highest-weight healthy node (`0` errors across 10 pre-kill + 20 post-kill queries in Step 3's 3-node failover test).

### The Latency Staircase & Lazy Payload Decoding

When we first ran the Step 3 benchmark on **500,000 × 128d vectors** (`K = 1,024`, `n_probe = 16`, `40 ms` synthetic RTT, `128 KiB` NVMe chunks), Hot RAM p50 missed our `< 5 ms` target. Profiling showed why: we were decoding UTF-8 `doc_id`s and JSON `attributes` for all ~4,000 scanned candidates across 16 probed clusters before selecting the top 10. Switching `ClusterBlockSlice` to score contiguous `vectors` into a bounded `top_k` heap and decode metadata *only* for the surviving 10 winners cut Hot RAM p50 to **`4.44 ms`**.

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig1_tiered_cache_staircase.svg" alt="Floe 3-Tier Elastic Cache Staircase and Singleflight Coalescing" loading="lazy" decoding="async" />
  </div>
  <figcaption>Floe 3-Tier Elastic Cache Staircase and Singleflight Coalescing</figcaption>
</figure>

Walking through the exact measurements from [`docs/bench_data/step3_pufferfish.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/step3_pufferfish.json):

| Tier & Consistency (`500k × 128d`, `n_probe=16`, `40 ms` RTT) | p50 (ms) | p95 (ms) | p99 (ms) | Obj-Store RTTs | Obj-Store Bytes |
| :--- | ---: | ---: | ---: | ---: | ---: |
| **Cold (`Strong`)** | `405.34` | `470.61` | `503.71` | `3.00` | `5,033,126 B` (`1.81%` of `277.3 MB`) |
| **Warm NVMe (`Strong`)** | `52.77` | `61.09` | `63.46` | `1.00` | `5,400 B` (`manifest.json` only) |
| **Hot RAM (`Strong`)** | `50.22` | `67.56` | `76.91` | `1.00` | `5,400 B` (`manifest.json` only) |
| **Warm NVMe (`Eventual`, `evict_ram()`)** | **`11.60`** | `13.93` | `14.23` | **`0.00`** | `0 B` (`17.0` NVMe hits) |
| **Hot RAM (`Eventual`)** | **`4.44`** | `7.55` | `7.72` | **`0.00`** | `0 B` (`18.0` RAM hits) |

Notice the crisp physics of `Strong` vs. `Eventual`: `Strong` pays **exactly 1 RTT (`~40 ms`)** to verify `manifest.json` (`5,400 B`) against object storage even when every index byte is hot in RAM (`50.22 ms`), whereas `Eventual` (TTL-bounded in-process manifest caching) drops to **`11.60 ms` on Warm NVMe** and **`4.44 ms` on Hot RAM**—a **91.2× median latency speedup** over cold object storage.

In the right panel of Figure 1, firing **50 simultaneous cold queries** against one namespace downloaded **`5,519,982 B` across `57` object-store operations**—byte-for-byte identical to a single cold query (**`1.0000×` amplification**, `2,793` coalesced chunk waits, `516.8 ms` total wall time vs. `276.0 MB` uncoalesced).

---

<h2 id="rabitq-simd">6. RaBitQ 1-Bit Quantization, Hand-Written SIMD & Range-Read BQ (<code>v0.4</code> + <code>v0.7</code>)</h2>

At 768 dimensions (3,072 bytes/vector), fetching full FP32 `postings.bin` blocks for 32–64 probed clusters still pushes tens of megabytes per query and eats RAM cache capacity quickly. In `v0.4`, we implemented **RaBitQ-inspired 1-bit Binary Quantization** ([`crates/floe-index-vec/src/bq.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-index-vec/src/bq.rs)) paired with hand-written ARM64 NEON and x86_64 AVX2/FMA SIMD kernels ([`crates/floe-index-vec/src/simd.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-index-vec/src/simd.rs)).

### The Math & Intuition Behind Floe's RaBitQ Quantizer

Naive sign quantization (`sign(x)`) fails badly when vector coordinates are anisotropic or clustered around an off-origin centroid. Floe's `RabitqRotator` follows three steps:

1. **Cluster-Centered Residuals:** Subtract the assigned centroid <strong>μ</strong><sub><em>c</em></sub> from each database vector (unit-normalized first for Cosine): <strong>r</strong><sub><em>i</em></sub> = <strong>x</strong><sub><em>i</em></sub> − <strong>μ</strong><sub><em>c</em></sub>.
2. **Deterministic Randomized Fast Walsh-Hadamard Transform (FWHT):** Pad <em>D</em> to <em>P</em> = max(64, next_pow2(<em>D</em>)), multiply by deterministic ±1 signs <em>D</em><sub>signs</sub> seeded from `rotation_seed` (`ChaCha8Rng`), and run an <em>O</em>(<em>P</em> log <em>P</em>) in-place Walsh-Hadamard transform:
   <div class="equation"><math display="block" xmlns="http://www.w3.org/1998/Math/MathML"><msub><mover><mi mathvariant="bold">r</mi><mo>~</mo></mover><mi>i</mi></msub><mo>=</mo><mfrac><mn>1</mn><msqrt><mi>P</mi></msqrt></mfrac><msub><mi>H</mi><mi>P</mi></msub><msub><mi>D</mi><mtext>signs</mtext></msub><msub><mi mathvariant="bold">r</mi><mi>i</mi></msub></math></div>
   The random orthogonal rotation spreads energy uniformly across all <em>P</em> coordinates so every sign bit carries equal information.
3. **1-Bit Packing + Unbiased Correction:** Pack `sign(r̃_i) >= 0` into `P / 64` `u64` words, and store two `f32` scalars per vector: the exact residual norm ‖<strong>r</strong><sub><em>i</em></sub>‖<sub>2</sub> and the RaBitQ inner-product correction factor:
   <div class="equation"><math display="block" xmlns="http://www.w3.org/1998/Math/MathML"><msub><mi>c</mi><mi>i</mi></msub><mo>=</mo><mfrac><msub><mrow><mo>‖</mo><msub><mover><mi mathvariant="bold">r</mi><mo>~</mo></mover><mi>i</mi></msub><mo>‖</mo></mrow><mn>1</mn></msub><mrow><msqrt><mi>P</mi></msqrt><mo>&#x2009;</mo><msub><mrow><mo>‖</mo><msub><mi mathvariant="bold">r</mi><mi>i</mi></msub><mo>‖</mo></mrow><mn>2</mn></msub></mrow></mfrac></math></div>

On disk and in RAM, total BQ storage (including block headers, `internal_ids`, `norms`, and `corrections`) shrinks vector footprint by **`18.11×` at 128d** (`512 B → 28.3 B/vec`, `32.0×` code-only) and **`21.90×` at 768d** (`3,072 B → 140.3 B/vec`, `24.0×` code-only).

### Why Symmetric 1-Bit Query Quantization Collapsed (and How 4-Bit Asymmetric Bit-Planes Fixed It)

On our very first Step 4 QA run, disabling BQ scored `0.9960–1.0000` Recall@10 on SPFresh-maintained clusters, while enabling symmetric 1-bit query BQ **collapsed to `0.4200` (32d) and `0.7720` (128d)**.

Why? Once SPFresh splits dense regions into tight sub-clusters, residual norms ‖<strong>x̂</strong><sub><em>i</em></sub> − <strong>μ</strong><sub><em>c</em></sub>‖<sub>2</sub> shrink dramatically. Quantizing the *un-centered* query <strong>q̂</strong> to 1 bit injected quantization noise larger than the true intra-cluster inner-product differences ⟨<strong>q̂</strong>, <strong>x̂</strong><sub><em>i</em></sub> − <strong>μ</strong><sub><em>c</em></sub>⟩.

The fix left database codes **100% 1-bit on disk** (`18.1×–21.9×` compression untouched) while changing query scoring to **centroid-centered query residuals** (<strong>q</strong> − <strong>μ</strong><sub><em>c</em></sub>) quantized into **4-bit asymmetric query bit-planes (<em>P</em><sub>0</sub>, <em>P</em><sub>1</sub>, <em>P</em><sub>2</sub>, <em>P</em><sub>3</sub>)**. Instead of a single `XOR + popcount`, Stage 1 evaluates a weighted bitwise `AND + popcount`:

<div class="equation"><math display="block" xmlns="http://www.w3.org/1998/Math/MathML"><msub><mtext>weighted</mtext><mi>i</mi></msub><mo>=</mo><munderover><mo>∑</mo><mrow><mi>b</mi><mo>=</mo><mn>0</mn></mrow><mn>3</mn></munderover><msup><mn>2</mn><mi>b</mi></msup><mo>·</mo><mtext>popcount</mtext><mo>(</mo><msub><mi>P</mi><mi>b</mi></msub><mo>&amp;</mo><msub><mi mathvariant="bold">b</mi><mi>i</mi></msub><mo>)</mo></math></div>

That single change lifted streaming SPFresh Recall@10 from `0.7720` to **`0.9520`** (`0.9960` at `8×` oversampling on 100k × 128d while reading just `1.051%` of `postings.bin`).

### Hand-Written NEON SIMD Kernel (`simd.rs`)

Because `words_per_vec == 2` (128 bits = one 16-byte NEON register) had high per-vector reduction overhead (`3.53×` on our first attempt), we wrote a 4-vector unrolled NEON kernel in [`crates/floe-index-vec/src/simd.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-index-vec/src/simd.rs#L1104-L1157) that keeps live SIMD registers `≤ 13` (zero stack spills) and combines all 4 bit-planes in `u8` lanes before pairwise widening (`vpaddlq_u8 → vpaddlq_u16 → vpaddq_u32`):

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

On Apple M4 Max (1,000-vector Criterion batches), this lifted `bq_and_popcount_4bit` to **`9.47×` (`1024b`) and `9.70×` (`2048b`)**, `bq_xor_popcount` to **`7.71×` / `7.25×`**, and FP32 rerank kernels (`vfmaq_f32`) to **`4.39×–9.80×`** over the portable scalar baseline.

### The Hidden `v0.6` Scaling Cliff: Full-File `bq_codes.bin` Downloads → 3-Wave Range-Read BQ (`v0.7`)

In `v0.4`–`v0.6`, we had a lurking architectural flaw: Wave 1 downloaded the **entire monolithic `bq_codes.bin`** alongside `centroids.bin` in parallel. At 100k × 128d (`2.8 MB`), that felt harmless. At 500k × 128d (`14.02 MB`), every cold query was downloading and CRC-verifying 14 MB just to inspect 32 of 2,048 clusters—and even Warm NVMe (`39.37 ms`) and Hot RAM (`11.74 ms`) paid full-file CRC/slice overhead! At 10M × 768d (`1.4 GB` of BQ codes), Wave-1 full-file prefetch would have completely broken serverless cold starts.

In `v0.7`, we embedded `bq_padded_bits`, `bq_rotation_seed`, and per-cluster `.bq` object keys directly in `centroids.bin` `v2`, set `full_bq_prefetch_threshold_bytes = 0` by default, and moved to **3-Wave Range-Read BQ** ([`crates/floe-index-vec/src/reader.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-index-vec/src/reader.rs#L470-L561)):
- **Wave 1:** Fetch `centroids.bin` only (`0` full BQ GETs).
- **Wave 2:** Parallel `get_immutable_range` for ONLY the `n_probe` selected clusters' `.bq` blocks (for legacy `v1` monolithic snapshots, batching the 40-byte `[0..40]` header range in the same parallel Wave 2). Verify each block's `block_crc` and run 4-bit RaBitQ SIMD Stage-1 scoring.
- **Wave 3:** Parallel `get_immutable_range` for ONLY the clusters containing surviving top-<em>M</em> Stage-1 candidates (`*.pst`), followed by exact FP32 SIMD reranking.

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig3_bq_range_and_simd.svg" alt="Range-Read BQ A/B, 1-Bit RaBitQ Footprint Compression, and NEON SIMD Speedups" loading="lazy" decoding="async" />
  </div>
  <figcaption>Range-Read BQ A/B, 1-Bit RaBitQ Footprint Compression, and NEON SIMD Speedups</figcaption>
</figure>

On the controlled A/B benchmark over **500,000 × 128d SIFT-1M** (`K = 2,048`, `n_probe = 32`, `12×` BQ, `40 ms` RTT, [`docs/bench_data/v07_bq_comparison.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/v07_bq_comparison.json)):
- BQ bytes read per cold query plunged **51.0×**: from **`14,016,428 B` (100.0%, 25 full GETs)** down to **`274,818 B` (1.95%, 0 full GETs)**.
- Even though Range-Read BQ adds a parallel Wave-2 RTT on cold misses, cold p50 was actually slightly *faster* (`486.18 → 485.43 ms`) because avoiding a 14 MB read+CRC outweighed the extra 40 ms parallel RTT.
- Best of all, **Warm NVMe p50 dropped 3.73× (`39.37 → 10.57 ms`)** and **Hot RAM p50 dropped 2.47× (`11.74 → 4.75 ms`)** with **identical `0.9400` Recall@10**.

---

<h2 id="spfresh-gc">7. SPFresh Incremental Maintenance, Cluster-Sharded Storage & Fail-Closed GC (<code>v0.4</code> + <code>v0.6</code> + <code>v0.7</code>)</h2>

Running global K-Means from scratch on every WAL compaction is fine for a static dataset and unusable for a live workspace receiving continuous edits. Following the **SPFresh** design ([`crates/floe-index-vec/src/spfresh.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-index-vec/src/spfresh.rs)), `BackgroundIndexer` runs initial K-Means++ only when `active_index` is `None`. On every subsequent compaction (`global_kmeans_runs == 0`):
- New upserts route directly to their nearest existing centroid.
- Deletes remove existing slots and increment each cluster's `deleted_count`.
- **Localized Split:** Any cluster exceeding `s_max` (default `512`) runs a localized 2-means split into two child clusters.
- **Localized Merge / Reassign:** Any cluster dropping below `s_min` (`16`) or exceeding `tombstone_ratio_threshold` (`0.30`) reassigns its surviving vectors to their nearest neighboring centroids.

In Step 4's streaming stress test (`50k` initial + `50k` streamed upserts + `10k` deletes across 5 rounds → `90,000` live docs, `523` clusters), Floe executed **`474` splits** and **`207` merges** with **`global_kmeans_runs == 0`** and **`0.9520` Recall@10**.

### War Story #1: How We Solved K-Means CPU Cost Yet Still Had 100.78% Write Amplification

That Step 4 result looked great—until we measured **bytes written to object storage** during incremental updates in `v0.6`.

Even though SPFresh only mutated ~2.5% of clusters per round (`2,400` upserts + `157` deletes over 3 rounds on `200,000 × 128d` SIFT-1M, `K = 1,024`), `v0.6` stored all 1,024 clusters inside a single monolithic `postings.bin` and monolithic `bq_codes.bin`. Under Invariant 1 (immutable objects), changing **one document** forced Floe to re-upload the entire `115.3 MB` index! That produced **`100.78%` write amplification per round** (**`302.35%` cumulative = `348.57 MB` written** across 3 tiny rounds).

In `v0.7`, we moved to **Cluster-Sharded Immutable Storage (`StorageLayout::ClusterSharded`)**:
1. Every cluster's postings and BQ codes live in their own write-once objects: `namespaces/<ns>/clusters/<cluster_ulid>.pst` and `<cluster_ulid>.bq`.
2. **Persistent `cluster_id`s and zero-rewrite reuse:** Renumbering cluster IDs or global `internal_id`s during compaction would invalidate the `block_crc` stored inside untouched `.pst` files. Instead, `apply_spfresh_update_sharded` preserves the exact `cluster_id`, `centroid`, `prior_internal_ids`, and `ReusableClusterRef` on every clean cluster—copying **only its 56-byte directory entry** into the new snapshot's `centroids.bin` (`0` bytes rewritten). Only dirty, newly split, or merge-target clusters upload fresh `<ulid>.{pst,bq}` objects.
3. **BM25 `wal_seq` locator verification & pure-vector `doc_locator` elision:** Reused clusters keep their original `internal_id`s, while BM25 assigns dense IDs independently and verifies `view.wal_seq(slot) == loc.wal_seq` on `v2` snapshots. On pure-vector namespaces (`fts_fields.is_empty()`), we also noticed that writing an unqueryable 16 B/doc `doc_locator` table wasted 3.2 MB (~2.8%) per round; omitting it when `field_count == 0` shaved another 2.8 percentage points off WA.

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig4_spfresh_write_amplification.svg" alt="SPFresh Monolithic vs Cluster-Sharded Write Amplification" loading="lazy" decoding="async" />
  </div>
  <figcaption>SPFresh Monolithic vs Cluster-Sharded Write Amplification</figcaption>
</figure>

On `200,000 × 128d` SIFT-1M (`K = 1,024`, `+2,400` upserts / `-157` deletes across 3 rounds, [`docs/bench_data/v07_spfresh_wa.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/v07_spfresh_wa.json)):

| Storage Layout | Global K-Means | Total Bytes Written (3 Rounds) | Avg WA / Round | Cumulative WA | Clean Clusters Reused | Dirty Rewritten | Splits / Merges | Post-Update Recall@10 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `v0.6` Monolithic | `0` | `348.57 MB` (`116.19 MB/rd`) | `100.78%` | `302.35%` | `0` (`0.0%`) | `3,068` | `6 / 5` | `0.9440` |
| **`v0.7` Cluster-Sharded** | **`0`** | **`19.05 MB`** (`6.35 MB/rd`) | **`5.50%`** (**18.3× lower**) | **`16.50%`** | **`2,992` (`97.5%`)** | **`76` (`2.5%`)** | `6 / 5` | **`0.9440`** |

### Zero-Copy CoW Branching & Fail-Closed Cross-Branch GC

Because snapshots, WALs, and `v2` cluster objects are immutable, **Copy-on-Write namespace branching** (`branch_namespace(src_ns, dst_ns)`) is almost trivially cheap: it reads `src_ns/manifest.json` and writes a new `dst_ns/manifest.json` via `create_if_absent` referencing the exact same `active_index` prefix and `wal_files` snapshot (`parent_branch` recorded). On a **1,000,000-document namespace**, creating 10 writable branches took **`10.934 ms` p50 (`14.197 ms` p99)** with an average manifest size of **`635 B`** and **`0 B` of index or WAL bytes copied**, with 4-way divergent write isolation verified ([`docs/bench_data/step6_final.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/step6_final.json)).

Shared immutable cluster objects across CoW branches, however, make Garbage Collection (`gc_sweep` in [`crates/floe-wal/src/gc.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-wal/src/gc.rs#L50-L362)) a minefield for subtle races. We hardened `gc_sweep` with four fail-closed defenses:

1. **Cross-Namespace `centroids.bin` Traversal:** `gc_sweep` lists every manifest under `namespaces/`, collects all active and non-expired `retained_indexes`, and parses every snapshot's `centroids.bin` (`extract_centroids_cluster_keys` in `floe-core`, avoiding circular crate dependencies) to build the global live set of `.pst`/`.bq` cluster keys—including objects owned under a parent namespace prefix referenced by child branches.
2. **Pre-Delete TOCTOU Re-Scan with Abort-on-Churn:** During Step 6 cold-start audit, we caught a TOCTOU window: if branch `b` is forked from `a` and `a` is deleted between `list_prefix("namespaces/")` and `load(a)`, ignoring `NotFound` could miss `b`'s inherited references. `gc_sweep` now runs a bounded pre-delete re-scan loop (`MAX_RESCAN_RETRIES = 3`); if any manifest disappears mid-scan and churn persists, it **aborts all deletions** for that sweep.
3. **Fail-Closed on Unreadable `centroids.bin`:** If any live snapshot's `centroids.bin` returns `NotFound` or `CorruptData` (`!all_centroids_ok`), `gc_sweep` refuses to delete *any* `.pst`/`.bq` cluster object rather than guessing.
4. **Crash-Safe Deletion Ordering + ULID TTLs:** When deleting an expired index directory, `gc_sweep` deletes data files first and **`index_meta.json` last** so `created_at_ms` age metadata survives an interrupted sweep; orphan `.pst`/`.bq` files decode their creation timestamp straight from the filename ULID and are protected until `retention_ttl` expires.

Under `v0.7`'s multi-branch GC chaos audit (`parent`, `child_a`, `child_b` executing **`182` concurrent queries** across active, branched, and superseded snapshots), `gc_sweep` reclaimed **`76` superseded `.pst`/`.bq` cluster objects + `5` index + `4` WAL objects**, protected **`249` live/shared objects**, and recorded **`0` missing/corrupt errors** and **`0` immutability violations**.

---

<h2 id="bm25-hybrid">8. Beyond Vectors: BM25 Block-Max WAND, Roaring Filters & Hybrid RRF (<code>v0.5-hybrid</code>)</h2>

Pure vector search struggles with exact identifiers (`ERROR_CODE_4092`, function names, SKU codes) and strict multi-tenant predicates (`WHERE tenant_id = 'b007' AND created_at >= ...`). In `v0.5-hybrid`, we built range-readable full-text search (`floe-index-fts`) and cluster-aware metadata filtering (`floe-filter`) directly onto the same object-storage physics.

### Range-Readable BM25 with Block-Max WAND

- **`bm25_dict.bin` (`FLOEFDI1`):** Stores corpus stats (`total_docs`, per-field `avg_doc_len`, `k1=1.2`, `b=0.75`), byte ranges for `doc_lens` and `doc_locator`, and a sorted array of `"{field}\0{term}"` entries pointing to each term's posting list plus its `max_term_score`.
- **`bm25_postings.bin` (`FLOEFPS1`):** Stores each term's postings in **128-document blocks** containing `[block_max_doc_id: u32][block_max_score: f32][LEB128 delta doc_ids][tf: u16 array]` plus a per-block `block_crc`, followed by per-field `doc_lens` and a 16-byte `doc_locator` table mapping `internal_id → (cluster_id, slot, wal_seq)`.

During query execution ([`crates/floe-index-fts/src/reader.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-index-fts/src/reader.rs)), Wave 1 fetches `bm25_dict.bin`, Wave 2 issues parallel `get_range` calls for ONLY the query terms' posting lists and the queried field's `doc_lens`, and executes **Block-Max WAND** early termination—skipping any 128-doc block whose upper-bound score sum cannot beat the current <em>k</em>-th heap threshold. Only the final winning `top_k` IDs resolve `doc_locator` and fetch their `doc_id`/payload from `postings.bin` / `*.pst`.

One subtle numerical detail: computing `block_max_score` in `f64` with `+ 1e-5` rounding slack prevented floating-point boundary mismatches from falsely pruning a tied winner. Against an independent exact Robertson/Lucene BM25 oracle on 100k docs ([`docs/bench_data/step5_hybrid.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/step5_hybrid.json)), Floe achieved **`0.00e0` max score delta**, pruned **`195.2` blocks (`47.8%` of `408.7` total)**, and touched only **`1.479%` of `postings.bin`** (`0` full GETs).

### Cluster-Aware Roaring Bitmap Filtering & Tri-State Logic

Pre-filtering vs. post-filtering is a classic ANN failure mode: post-filtering at 1% selectivity returns 0 results, while naive pre-filtering scans the entire index. `attrs.bin` (`FLOEATR1`, [`crates/floe-filter/src/format.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-filter/src/format.rs)) splits metadata into two range-readable waves aligned to IVF clusters:

- **Wave 1 (`[0 .. summary_total_len]`, verified by `summary_crc32c`):** Per-cluster numeric `[min_val, max_val]`, boolean presence flags, and a **256-bit `StringBloom256`** filter (3 probes via double-hashed `splitmix64` over FNV-1a) per categorical field. Any cluster that *cannot* match the `FilterExpr` AST is pruned before touching a single vector or Roaring Bitmap.
- **Wave 2 (Parallel `get_range` per surviving probed cluster):** Per-cluster serialized **`RoaringBitmap`**s (mapping local slots `0..doc_count`) for categorical attributes and contiguous `i64`/`f64` columnar arrays for range predicates.

Two real bugs emerged while hardening `floe-filter` and `floe-query`:
1. **Tri-State `Wave2Mask::UpperBound` for Negated Conjuncts:** Cold-start review caught that when `FilterExpr::And` contained one indexed filterable predicate and one unindexed attribute, returning `Wave2Mask::Exact(bm)` caused an enclosing `FilterExpr::Not(...)` to invert a superset mask into **false negatives**. Introducing tri-state `Wave2Mask::Exact | UpperBound | Unknown` forces `Not(UpperBound)` to degrade safely to `Unknown` (post-fetch exact `eval_filter`).
2. **Balancing Recall vs. the `< 5%` `postings.bin` Budget Under Selectivity:** Under 1% uniform selectivity, `dynamic_n_probe` expands cluster probing so recall stays high—but uncapped `bq_oversample = 16` spilled slightly over our 5% postings budget (`5.219%`), while blindly down-capping `bq_oversample` to `2–3` crushed 50%-selectivity recall to `0.6800`. Preserving full `bq_oversample >= 16` whenever `surviving_clusters <= cluster_count * 35 / 1000` and bounding Stage-2 slots above that threshold resolved both extremes simultaneously.

Combined with **Reciprocal Rank Fusion (RRF, `k = 60`)** and configurable weighted fusion—cleanly merged with unindexed WAL docs—here are the verified Step 5 results (`100k × 128d` Cosine, `K = 781`, `40 ms` synthetic RTT, [`docs/bench_data/step5_hybrid.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/step5_hybrid.json)):

| Workload (`100k × 128d`, `40 ms` RTT) | Recall@10 | Cold p50 (ms) | Warm NVMe p50 (ms) | Hot RAM p50 (ms) | `postings.bin` Read | Full GETs | Notes |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| **Filtered Vector (`50%`)** | **`0.9800`** | `385.66` | `13.59` | `4.70` | **`1.547%`** | `0` | `16.0` clusters probed |
| **Filtered Vector (`10%`)** | **`1.0000`** | `403.97` | `12.00` | `4.43` | **`1.849%`** | `0` | `5.0` clusters pruned |
| **Filtered Vector (`1%`)** | **`1.0000`** | `510.77` | `14.61` | `6.08` | **`2.874%`** | `0` | **`221.0` clusters pruned**, `31.1` probed |
| **Pure BM25 (Block-Max WAND)** | **`1.0000`** | `573.92` | `33.79` | `22.84` | **`1.479%`** | `0` | `195.2` blocks pruned, `0.00e0` delta |
| **Hybrid RRF (`k = 60`)** | **`1.0000`** | `851.00` | `42.10` | `29.73` | `6.109%` (`vec+fts`) | `0` | `MRR@10 = 1.0000` |

---

<h2 id="benchmarks">9. Real-World Benchmarks: Synthetic Lies vs. SIFT-1M Truth (<code>v0.7</code>)</h2>

### War Story #2: Why Our Early `1.0000` Recall Curve Was Misleading (and Commit `d70af30`)

Look back at Step 2 (`docs/bench_data/step2_ivf_curve.json`): `n_probe = 4` out of `781` clusters hit **`1.0000` Recall@10**. Any systems engineer who has tuned ANN indexes knows that number should set off alarm bells.

Our early `v0.2`–`v0.6` synthetic generator drew vectors from well-separated isotropic Gaussian modes. When queries live deep inside isolated balls, even a lazy IVF index with `n_probe = 4` finds 100% of true nearest neighbors effortlessly. That tells you nothing about boundary-straddling real-world embeddings.

In `v0.7`, we built native `.fvecs`/`.ivecs` parsers, a SHA-256-verified **TEXMEX SIFT-1M** auto-downloader (`floe-bench dataset fetch-sift1m`), generic JSONL/raw-f32 loaders, and an offline `hard_zipf_isotropic_fallback` generator (`crates/floe-bench/src/datasets.rs`) where naive `n_probe = 4` honestly drops below `0.70`.

Even *after* tagging `v0.7-production-hardening`, running the test suite on a fresh clone without SIFT-1M cached exposed one more subtle synthetic-distribution bug: in `gate_d_spfresh_write_amplification_and_shared_cluster_gc_chaos`, the offline fallback generated `64` synthetic modes while asking K-Means to partition them into `init_k = 1,024` clusters—splitting every tiny mode into 16 heavily overlapping shards and dropping offline Gate D recall to `0.8200`! Matching the fallback mode count to `init_k` in commit [`d70af30`](https://github.com/richardyliu/Floe/blob/main/crates/floe-bench/tests/v07_hardening_gate.rs#L934-L942) fixed the offline test cleanly without touching a single line of engine code.

### Real TEXMEX SIFT-1M (`1,000,000 × 128d` L2) & Hard-768d Curves

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig2_sift1m_recall_latency_bytes.svg" alt="Real TEXMEX SIFT-1M Recall, BQ Oversampling, Bytes Read and Cold/Warm/Hot Latency" loading="lazy" decoding="async" />
  </div>
  <figcaption>Real TEXMEX SIFT-1M Recall, BQ Oversampling, Bytes Read and Cold/Warm/Hot Latency</figcaption>
</figure>

Here is the complete, unvarnished benchmark table from [`docs/bench_data/v07_real_bench.json`](https://github.com/richardyliu/Floe/blob/main/docs/bench_data/v07_real_bench.json) (`100` SIFT-1M queries evaluated against exact `.ivecs` ground truth, `K = 2,048`, `40 ms` synthetic RTT, `128 KiB` NVMe chunks, **`0` full BQ or postings GETs**, **`0` immutability violations**):

| Dataset / Sweep | `n_probe` | `bq_os` | Recall@10 | Cold p50 / p95 (ms) | Warm NVMe p50 (ms) | Hot RAM p50 (ms) | BQ % Read | Postings % Read |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **SIFT-1M (`1M × 128d` L2)** | `4` | `12×` | `0.6660` | `362.81 / 619.31` | `4.99` | `1.88` | `0.237%` (`66.6 KB`) | `0.237%` (`1.29 MB`) |
| **SIFT-1M (`1M × 128d` L2)** | `8` | `12×` | `0.7980` | `393.92 / 602.16` | `26.15` | `3.22` | `0.467%` (`131.3 KB`) | `0.450%` (`2.45 MB`) |
| **SIFT-1M (`1M × 128d` L2)** | `16` | `12×` | `0.8950` | `503.43 / 732.71` | `30.23` | `5.69` | `0.911%` (`255.9 KB`) | `0.767%` (`4.18 MB`) |
| **SIFT-1M (`1M × 128d` L2)** | **`32`** | **`12×`** | **`0.9540`** | `629.25 / 845.48` | `32.89` | `12.08` | **`1.781%`** (`500.5 KB`) | **`1.160%`** (`6.32 MB`) |
| **SIFT-1M (`1M × 128d` L2)** | **`64`** | **`12×`** | **`0.9760`** | `821.68 / 1037.11` | `25.71` | `13.40` | **`3.484%`** (`979.3 KB`) | **`1.513%`** (`8.25 MB`) |
| **SIFT-1M (`bq_oversample`)** | `64` | `4×` | `0.8760` | `636.27 / 961.82` | `44.65` | `10.27` | `3.484%` (`979.3 KB`) | `0.844%` (`4.60 MB`) |
| **SIFT-1M (`bq_oversample`)** | `64` | `8×` | **`0.9500`** | `774.64 / 1037.81` | `21.26` | `11.10` | `3.484%` (`979.3 KB`) | `1.250%` (`6.82 MB`) |
| **SIFT-1M (`bq_oversample`)** | `64` | `12×` | **`0.9760`** | `811.21 / 1013.33` | `33.65` | `14.94` | `3.484%` (`979.3 KB`) | `1.513%` (`8.25 MB`) |
| **SIFT-1M (`bq_oversample`)** | **`64`** | **`16×`** | **`0.9810`** | `790.19 / 984.47` | **`23.23`** | **`12.82`** | **`3.484%`** (`979.3 KB`) | **`1.702%`** (`9.28 MB`) |
| **Hard Zipf (`100k × 768d` Cos)** | `4` | `12×` | `0.6020` | `574.90 / 967.97` | `8.46` | `3.01` | `0.893%` (`125.3 KB`) | `0.892%` (`2.77 MB`) |
| **Hard Zipf (`100k × 768d` Cos)** | `16` | `12×` | `0.8160` | `779.23 / 1065.96` | `18.35` | `10.21` | `3.229%` (`453.0 KB`) | `3.022%` (`9.39 MB`) |
| **Hard Zipf (`100k × 768d` Cos)** | **`64`** | **`12×`** | **`0.9480`** | `1363.95 / 1916.57` | `46.93` | `30.00` | `12.852%` (`1.80 MB`) | `7.472%` (`23.21 MB`) |

Look at what real data tells us immediately:
- On real **SIFT-1M**, `n_probe = 4` drops to `0.6660`, climbs cleanly to **`0.9540`** at `n_probe = 32` (`1.781%` of 28.1 MB BQ, `1.160%` of 545.2 MB postings), and reaches **`0.9810`** at `n_probe = 64, 16×` oversampling while still reading only **`1.702%` of postings** and running at **`23.23 ms` Warm NVMe / `12.82 ms` Hot RAM**.
- Look at Stage-1 BQ filtering efficiency: at `n_probe = 64` (3.125% of clusters), `bq_oversample = 8×` touches only `1.250%` of postings—meaning 4-bit RaBitQ Stage 1 **prunes 60% of the probed clusters** before Wave-3 FP32 reranking even touches object storage.
- Also notice why Cold p50 rises from `362 ms` (`n_probe = 4`) to `822 ms` (`n_probe = 64`) on 1M vectors: even though logical RTT waves remain flat at `4.00` (`manifest` + `centroids` + Wave-2 BQ + Wave-3 postings), each `LocalFsObjectStore` chunk fetch acquires file handles and injects `40 ms` synthetic RTT per chunk across ~120+ concurrent 128 KiB sub-ranges, exposing Tokio timer & thread-pool scheduling jitter at high fan-out—a realistic preview of S3 tail-latency amplification when fan-out grows.

### Cloud Infrastructure Cost Economics (10M / 100M / 1B × 768d Vectors)

Using our measured `768d` 1-bit RaBitQ footprint (`21.90×` total compression → `~140.3 B/vec`) and measured cold S3 GET counts (`19` GETs/cold query from `step6_final.json`), [`build_cloud_cost_model`](https://github.com/richardyliu/Floe/blob/main/crates/floe-bench/src/step6.rs#L1167-L1235) compares three architectures at **10M queries/month** across **10M, 100M, and 1B × 768d vectors**:

- **RAM-Resident HNSW:** `1.5×` raw FP32 bytes pinned in cloud DRAM at `$7.50/GB-mo`.
- **Floe S3 Serverless:** `1.30×` raw FP32 object storage (FP32 postings + BQ + BM25/attrs) at AWS S3 `$0.023/GB-mo` + `$0.0004 / 1,000 GETs` across all 10M queries/month (`190M` GETs/mo = `$76.00/mo` fixed request component).
- **Floe R2 + NVMe + BQ Hot Cache:** Backing storage on Cloudflare R2 (`$0.015/GB-mo`, `$0` egress) + 100% of 1-bit BQ codes pinned in RAM (`21.90×` smaller than FP32 at `$7.50/GB-mo`) + 20% hot postings cached on NVMe (`$0.35/GB-mo`).

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-floe/fig5_cloud_cost_comparison.svg" alt="Monthly Cloud Infrastructure Cost Comparison at 10M, 100M, and 1B Vectors" loading="lazy" decoding="async" />
  </div>
  <figcaption>Monthly Cloud Infrastructure Cost Comparison at 10M, 100M, and 1B Vectors</figcaption>
</figure>

| Scale (`768d`, `10M` Q/mo) | HNSW RAM (GiB) | Floe BQ RAM (GiB) | Floe Object Storage (GiB) | HNSW RAM Cluster (`$/mo`) | Floe S3 Serverless (`$/mo`) | Floe R2 + NVMe/BQ (`$/mo`) | Savings (Serverless / Cached) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **10M** (`28.6 GiB` FP32) | `42.9` | `1.3` | `37.2` | `$321.87` | `$76.86` | **`$12.96`** | **76.1% / 96.0%** |
| **100M** (`286.1 GiB` FP32) | `429.2` | `13.1` | `371.9` | `$3,218.65` | **`$84.55`** | `$129.59` | **97.4% / 96.0%** |
| **1B** (`2,861.0 GiB` FP32) | `4,291.5` | `130.6` | `3,719.3` | `$32,186.51` | **`$161.54`** | `$1,295.95` | **99.5% / 96.0%** |

Notice the crossover between 10M and 100M: at 10M vectors, S3 GET request fees (`$76.00/mo`) dominate the `$0.86/mo` S3 storage bill, making R2 + local NVMe/BQ cheaper (`$12.96/mo`) *and* faster. Past 100M–1B vectors, cold serverless S3 scales almost flat (`$84.55 → $161.54/mo`, **99.5% cheaper** than HNSW), while keeping all 1B vectors warm in R2 + 20% NVMe + 1-bit BQ RAM costs `$1,295.95/mo` (**96.0% cheaper** than `$32,186.51/mo`). *(Caveat: these are raw infrastructure storage/memory/GET unit costs—compute instances for query/indexing and multi-AZ redundancy are excluded equally from all three baselines.)*

---

<h2 id="http-mcp">10. Turning Floe into a Real Tool: HTTP REST + Pluggable-Embedder MCP Server</h2>

A search engine that only runs inside `cargo bench` isn't a tool. `floe-server` ([`crates/floe-server/`](https://github.com/richardyliu/Floe/tree/main/crates/floe-server/)) exposes two production interfaces sharing the exact same `AppState` and tiered cache:

1. **Self-Hosted HTTP REST + Prometheus `/metrics` (`--mode http`):** Axum JSON endpoints (`/health`, `/metrics`, `/v1/namespaces/{ns}/{upsert,delete,query,branch,index,stats}`, `DELETE /v1/namespaces/{ns}`) plus a ready-to-run [`docker-compose.yml`](https://github.com/richardyliu/Floe/blob/main/docker-compose.yml) launching MinIO + bucket init + a 2-node Floe cluster with independent NVMe volumes.
2. **Stdio MCP Server for Coding Agents (`--mode mcp`):** Speaks JSON-RPC 2.0 over stdin/stdout with four tools (`index_directory`, `search_codebase`, `create_branch`, `delete_branch`), chunking source files into 60-line overlapping windows (10-line overlap) and combining semantic vector search + BM25 + path/language filtering.

In `v0.7`, we replaced the hardcoded `128d` feature-hash embedder with an async **`Embedder` trait** ([`crates/floe-server/src/embed.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-server/src/embed.rs#L22-L32)) supporting three built-in providers:
- **`--embed-provider ollama`**: Free, local, private embeddings via Ollama's native `/api/embed` batch endpoint (e.g., `nomic-embed-text`, `768d`).
- **`--embed-provider openai-compat`**: Any OpenAI `/v1/embeddings`-compatible API (OpenAI, Voyage, vLLM, Fireworks) with bounded batch concurrency, response `index` sorting, and exponential retry honoring HTTP `Retry-After` on 429/5xx.
- **`--embed-provider hash`**: Zero-dependency deterministic offline fallback (`128d`).

New namespaces automatically inherit `embedder.dim()` into `manifest.json` and reject mismatched embedder dimensions with `FloeError::SchemaMismatch`. Paired with `10.9 ms` zero-copy `create_branch`, a coding agent can mirror a Git branch (`git checkout -b feat/refactor` → `create_branch("repo_main", "repo_feat")`), index only modified files into the child namespace, run hybrid semantic+BM25 code search in isolation, and delete the branch on merge with zero impact on `repo_main`.

---

<h2 id="critique">11. Honest Engineering Critique: What Separates Floe v0.7 from Production Cloud Scale</h2>

Building Floe from scratch taught us where the easy 80% ends and where the truly hard production database engineering begins. If you deployed Floe `v0.7` into a production multi-tenant SaaS cluster tomorrow, you would hit five concrete limitations that production-scale cloud search engines must solve:

### 1. Vector-Centric Cluster Storage vs. Full Columnar SoA & Vectorized Analytics
Floe's `ClusterBlock` is SoA for vectors, IDs, and `wal_seqs`, **but stores document attributes as packed JSON blobs** (`payload_blob`) alongside a separate `attrs.bin` index. That works well for key-value filters and `top_k` payload materialization, but it cannot execute vectorized `GROUP BY` aggregations, `COUNT(*)`, regex/prefix scans, or columnar projections without deserializing JSON. Moving to full columnar attribute blocks (dictionary/RLE/bit-packed encodings per column) is a prerequisite for analytical hybrid search.

### 2. Indexer Read Amplification (`load_prior_clusters`)
We cut SPFresh **write amplification** from `100.78%` down to `5.50%`, which saves S3 PUTs and write bandwidth. However, inspect [`crates/floe-indexer/src/lib.rs`](https://github.com/richardyliu/Floe/blob/main/crates/floe-indexer/src/lib.rs#L336-L435) and you will see an honest shortcoming: `load_prior_clusters` still reads **every prior cluster's `.pst` block into memory** during incremental compaction to check doc IDs for updates/deletes and rebuild global `bm25_*.bin` and `attrs.bin`! On a 200k-vector namespace that takes a few seconds; on a 50M-vector namespace, incremental compaction would OOM a 16 GB indexer node and pay 100% read amplification on every run. Closing this gap requires:
- A lightweight doc-ID → `(cluster_id, wal_seq)` mapping (or per-cluster Bloom/Cuckoo index) so compaction only fetches *dirty* clusters touched by incoming WAL deltas, and
- Sharded/LSM-style incremental BM25 and `attrs.bin` segments rather than whole-snapshot rebuilds.

### 3. Single-Level Flat `centroids.bin` & Single-Index Namespace Ceiling (~10M Vectors)
In Floe `v0.7`, every namespace has a single `active_index` whose `centroids.bin` holds all <em>K</em> centroids in one flat file. At `1M × 128d` (`K = 2,048`), `centroids.bin` is a crisp `1.2 MB`. At `100M × 768d` (`K = 65,536` to keep clusters ~1,500 docs), a flat `centroids.bin` balloons to **~205 MB**—destroying Wave-1 cold latency and RAM footprint. Supporting 100M–1B vectors inside a *single* namespace requires **hierarchical 2-level centroids** (e.g., 256 coarse super-centroids pointing to range-readable sub-centroid blocks) plus **internal horizontal sharding** across multiple independent index partitions per namespace.

### 4. Single-Node Group Commit & Static Rendezvous Routing
`RendezvousRouter` assumes a static node list with local `/health` probes, and `GroupCommitWalWriter` coalesces batches only within a single process. At 1,000,000+ namespaces in production, you need dynamic service discovery (consistent-hash ring rebalancing with graceful cache handoff), explicit write-affinity routing so rolling deploys don't trigger transient 8-node CAS storms (`73.9 ops/s`), hotspot read fan-out when one viral tenant saturates a single node's NIC, and per-tenant RAM/NVMe cache quotas so one noisy neighbor cannot evict 500 quiet tenants.

### 5. Cloud Tail-Latency, Storage Engine & Deterministic Simulation Hardening
Our `40 ms` synthetic RTT injector faithfully models median S3 latency, not S3's real-world **p99.9 tail spikes** (a single 800 ms straggler `get_range` out of 64 parallel requests stalls the entire wave). Production object-storage engines layer on:
- **Hedged requests** (re-issuing slow `get_range` calls after p95 timeout, safe because every object is immutable),
- **Linux `io_uring` + `O_DIRECT`** for the NVMe chunk cache (avoiding double-buffering in the OS page cache and `spawn_blocking` thread-pool overhead),
- **Envelope/KMS encryption at rest** per tenant, and
- **Deterministic simulation testing** (à la FoundationDB / TigerBeetle) injecting clock skew, partial NVMe writes, S3 503 slowdowns, and mid-CAS process crashes across thousands of seeded schedules.

---

<h2 id="reproduce">12. Appendix: Reproduce Every Number Yourself</h2>

Every benchmark table and chart in this post is backed by archived raw JSON/CSV artifacts in [`docs/bench_data/`](https://github.com/richardyliu/Floe/tree/main/docs/bench_data/) and reproducible from the repository.

### Baseline Measurement Environment
- **Hardware:** Apple M4 Max (14-core ARM64, NEON SIMD), 36 GB Unified Memory, Apple NVMe SSD
- **Toolchain:** `rustc 1.100.1 (20ddd0171 2026-11-25)` / `cargo 1.100.1`
- **Synthetic Cloud Physics:** `LocalFsObjectStore` wrapped in `InstrumentedObjectStore` (`40 ms` base RTT, `128 KiB` NVMe cache chunks)
- **Git Revision:** `v0.7-production-hardening` (`1cb832c`) + Gate D offline-fallback fix (`d70af30`)

### Exact Reproduction Commands

```bash
# 1. Verify formatting, lints (zero warnings), and full release test suite (135 tests)
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --workspace --release

# 2. Reproduce Criterion SIMD microbenchmarks (NEON on ARM64 / AVX2 on x86_64)
cargo bench -p floe-index-vec --bench simd_bench

# 3. Reproduce Steps 1-6 milestone curves
cargo run --release -p floe-bench -- step1 --output-dir docs/bench_data
cargo run --release -p floe-bench -- step2 --output-dir docs/bench_data
cargo run --release -p floe-bench -- step3 --output-dir docs/bench_data
cargo run --release -p floe-bench -- step4 --output-dir docs/bench_data
cargo run --release -p floe-bench -- step5 --output-dir docs/bench_data
cargo run --release -p floe-bench -- step6 --output-dir docs/bench_data

# 4. Download SHA-256-verified TEXMEX SIFT-1M and run the full v0.7 real-world suite
cargo run --release -p floe-bench -- dataset fetch-sift1m
cargo run --release -p floe-bench -- v07-real-bench \
  --output-dir docs/bench_data \
  --sift-dir .floe-data/datasets/sift1m \
  --queries 100 \
  --clusters 2048 \
  --synthetic-rtt-ms 40 \
  --bq-ab-docs 500000 \
  --spfresh-docs 200000

# 5. Regenerate all 8 publication figures (3 diagrams + 5 benchmark charts, PNG + SVG)
python3 docs/writeup/generate_charts.py
```
