---
title: "Building Arod: A Zero-Copy Edge LLM & MoE Inference Engine in C++20, Metal, and Rust"
author: "Richard Liu"
date: "2026-12-16"
summary: "How I built an on-device LLM and MoE inference engine from scratch in C++20, ARM64 NEON, Apple Metal, Hexagon FastRPC, and Rust, with zero hot-path heap allocations and a 671 KiB static library. A post-M5 audit found 22 tok/s Metal decode and a 3.43 GiB KV cache RSS spike; batched NoCopy Metal, demand-paged mmap KV, tied Q4 embeddings, and 64x64x32 MMA64 kernels then brought LFM2-350M to 671 tok/s and Qwen2.5-0.5B RSS to 21.5% below llama.cpp, and QD=8 NVMe MoE with Gated DeltaNet fits a 35B-A3B model under 3 GiB."
repo: "https://github.com/richardyliu/arod"
sections:
  - id: "memory-wall"
    label: "Edge Memory Wall"
  - id: "architecture"
    label: "Architecture"
  - id: "cpu-roofline"
    label: "CPU & T-MAC LUT"
  - id: "post-m5-audit"
    label: "Post-M5 Reckoning"
  - id: "rss-hardening"
    label: "RSS & Tied Q4"
  - id: "hybrid-models"
    label: "LFM2 & DeltaNet"
  - id: "metal-q2-spec"
    label: "Prefill, Q2 & Spec"
  - id: "nvme-moe"
    label: "NVMe MoE & <3 GiB"
  - id: "cli-and-size"
    label: "Rust CLI & Size"
---

<h2 id="memory-wall">1. Edge inference is limited by memory and I/O</h2>

Most LLM serving systems are designed around datacenter GPUs, with high batch sizes, plenty of HBM, and compute-bound matrix multiplications. A laptop, a phone, or a background desktop daemon has the opposite constraints.

Single-stream autoregressive decode has an arithmetic intensity close to 1 FLOP per byte of weight loaded. A 350M to 35B parameter model running on-device hits three limits long before peak ALU throughput matters:

1. Resident memory (RSS) decides whether the engine can run alongside other apps. A naive 128K-context KV cache allocated with `posix_memalign` and `memset` commits `3.43 GiB` of physical RAM for a 350M model before generating a single token. Duplicating tied embeddings in FP16 alongside a quantized `lm_head` adds another `272 MiB` on `Qwen2.5-0.5B`. On an 8 GiB phone or a 16 GiB laptop running an always-on agent daemon, the OS kills a process with that much RSS.
2. Memory bandwidth and sync overhead dominate decode. On an Apple M4 Max, all 10 performance cores saturate DRAM at `285.05 GB/s` Triad. Adding the 4 efficiency cores under static partitioning drops Copy bandwidth from `312.74 GB/s` down to `152.40 GB/s`. On Apple Metal, committing one `MTLCommandBuffer` per operator with `waitUntilCompleted` incurs ~240 CPU-GPU round trips per token and caps decode at `18–22 tok/s`, regardless of how fast the shaders are.
3. Large sparse MoE models exceed DRAM entirely. A 35B-A3B Mixture-of-Experts model (256 experts per layer, `top_k = 8`) needs `~17 GiB` in 4-bit weights even though each token activates only `~3B` parameters. Streaming cold experts synchronously from NVMe stalls the pipeline unless I/O queue depth, cache eviction, prefill batching, and cross-layer prefetching are designed directly into the binary weight layout.

Arod (`arod`) is a from-scratch on-device LLM/MoE inference engine and Rust control plane built around those constraints: `71,980` non-generated lines of code (`55,295` source and benchmarks + `16,685` tests across `88` files, excluding one auto-generated Metal shader header), developed across 10 milestones (`M0` through `M8`, including `M6.5`) and 25 logged single-variable experiments (`EXP-000` through `EXP-024`). It compiles with plain `clang++`, `make`, and `cargo`, links zero external ML runtimes, enforces `decode_heap_allocs == 0` under live macOS `malloc_logger` + C++ `operator new` hooks, and fits all four backends (`CPU_REF`, `CPU_SIMD`, `METAL`, `HTP_SIM`) inside a `671.41 KiB` static archive (`libarod.a`) and a `2.06 MiB` Rust CLI binary.

### The short version

Arod started as a clean-room C++20/NEON/Metal/Hexagon inference engine. After `M5`, a head-to-head audit against `llama.cpp` found `22 tok/s` Metal decode, `2×` Metal RSS, an unquantized `272 MB` `lm_head`, and a `3.43 GiB` KV cache allocation bug. I spent `M6` through `M8` fixing each bottleneck, one controlled experiment at a time.

Headline results measured on an Apple M4 Max (`10` P-cores + `4` E-cores, `36 GiB` Unified Memory, Apple clang 17.0.0) against `llama.cpp` (`v1.1.1`, build `12977`, commit `1579b0254`):

| In plain English | Measured Arod result | Technical detail and milestone |
| :--- | :--- | :--- |
| CPU kernels reach 85% of M4 Max DRAM ceiling | `Q4_TILE GEMV`: `243.00 GB/s` (`85.2%` of `285.05 GB/s` Triad); `Q4_LUT` (`vqtbl1q`): `187.02 GB/s` (`65.6%`); `Q4_TILE GEMM` (`i8mm`): `1,213.65 GFLOPS` (`1.30×` FP16) | 8-row `vmmlaq_s32` GEMM + 13-bit split `vqtbl1q_s8` binary-tree reduction (`M2`, `EXP-003` to `EXP-006`) |
| Pure Metal decode 19.9× faster, prefill 4.0× faster | `Qwen2.5-0.5B Q4` (`p=512`): `18.5 → 368.5 tok/s` decode (`91.7%` of `llama -ngl 99`), `2,528 → 10,052 tok/s` prefill (`84.5%` to `89.0%` of `llama`) | Zero-copy `NoCopy` slabs + single-CB batched graphs + 16-SG `attention_decode_kernel` + `64x64x32` `half8x8` MMA64 (`M6` to `M8`, `EXP-012`, `014`, `017`) |
| Beats or matches `llama.cpp` on real LFM2-350M | CPU `-t 10`: `617.09 tok/s` (`1.01×` vs `llama Q4_0` at `-22.4%` RSS; tied-Q4 `612.81` at `-54.2%` RSS) · Metal: `671.22 tok/s` (`99.9%` of `llama`) and `14,043 tok/s` prefill | Native `ShortConv1D` + `-62.5%` sparse KV + `O(1)` `ConvStateCache` + tied-Q4 embeddings (`M6` to `M8`, `EXP-013`, `016`, `021`) |
| Cuts naive 128K RSS by 93% and beats `llama` Metal RSS | `LFM2-350M` default/128K CPU RSS: `3.43 GiB → 245.25 MiB` (`-93.0%`), Metal 128K: `388.23 MiB` · `Qwen2.5-0.5B` tied-Q4 Metal: `439.94 MiB` (`-21.5%` below `llama -ngl 99` `560.78 MiB`) | Demand-paged `MAP_PRIVATE | MAP_ANONYMOUS` KV + zero-fault Metal `NoCopy` + `O(1)` NEON `dequant_row` (`M6.5`, `EXP-015` to `EXP-016`) |
| 2-bit `Q2_LUT` and lossless speculative decode | `Q2_LUT` (`0.3125 B/param`): `1.57×–2.75×` CPU & `2.12×` Metal GEMV vs `Q4_TILE`; `LFM2` `121.9 MiB` (`320.1 MiB` Metal RSS) · Prompt Lookup: `2.14×` CPU (`465`) & `1.41×` Metal (`919 tok/s`), 100% greedy exact | Asymmetric 2-plane `vqtbl1q_s8` + bit-exact KV/Conv/DeltaNet rollback; `0 B` / `0%` overhead when off (`M7`, `EXP-018` to `EXP-019`) |
| 256-expert NVMe MoE and `< 3 GiB` 35B-A3B budget | `stress_moe_256e_q4` (`332 MiB` @ `48 MiB` cap, actual `45.34 MiB` RSS): `-71.9%` cold NVMe stall (`115.0 → 32.3 ms`), `9.25×` prefill flash read cut (`2,592 → 280.3 MiB`), `0.000e+00` parity | QD=8 `F_NOCACHE` `pread` + CSR Expert-Grouped Prefill + Learned/Markov Prerouter + 30 DeltaNet + 10 GQA sparse state (`M8`, `EXP-021` to `EXP-024`) |
| Zero decode allocations and capped binary size | `decode_heap_allocs == 0` across CPU/Hybrid/MoE/HTP (`0` C `malloc` + `0` C++ `new`); `libarod.a = 671.41 KiB` (`<= 750 KiB`), `arod = 2.06 MiB` (`<= 2.50 MiB`) | Live macOS `malloc_logger` + `operator new` tests, 9/9 Release (`105,608` checks), 9/9 ASan/UBSan, `ENABLE_{METAL,HTP_SIM,SPEC}=0` (`M0` to `M8`) |

---

<h2 id="architecture">2. Architecture, <code>.arod</code> v1 wire layout, and hard invariants</h2>

Arod has two parts: a C99/C++20 execution library (`libarod.a`) and a safe Rust control plane (`cli/`). All cross-language state passes through four frozen C99 headers in [`include/arod/`](https://github.com/richardyliu/arod/tree/main/include/arod) compiled with `-Wall -Wextra -Werror -pedantic` and `-fno-exceptions -fno-rtti`.

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-arod/fig0_architecture_overview.svg" alt="Arod End-to-End Architecture: Rust Control Plane, Zero-Alloc C++20 Runtime, and 4 Backends" loading="eager" decoding="async" />
  </div>
  <figcaption>Arod End-to-End Architecture: Rust Control Plane, Zero-Alloc C++20 Runtime, and 4 Backends</figcaption>
</figure>

### Codebase layout (`71,980` non-generated LOC across `88` files)

| Module | Files | LOC | Responsibility |
| :--- | ---: | ---: | :--- |
| `include/arod/` | 4 | 811 | Frozen C99/C++20 ABI: `arod_types.h`, `arod_format.h` (256B header, 160B directory, `Q2_LUT`), `arod_backend.h` vtable, `arod.h` |
| `core/` | 25 | 12,883 | `mmap_loader`, static `Arena`, demand-paged sparse `KVCache`, `ConvStateCache`, `DeltaNetStateCache`, `MoEOffloadManager`, `SparseLoader`, `RecoverLoRA`, `SpeculativeDecoder`, `ThreadPool`, `ModelRunner` |
| `kernels/` | 14 | 7,265 | Portable scalar reference, ARM64 NEON/`dotprod`/`i8mm` GEMV/GEMM, T-MAC `vqtbl1q` `Q4_LUT`/`Q2_LUT`, LUT Softmax/RMSNorm, `ShortConv1D`, `Gated DeltaNet`, `O(1)` `dequant_row` |
| `backends/cpu/` | 1 | 1,104 | `AROD_BACKEND_CPU_REF` and `AROD_BACKEND_CPU_SIMD` vtable dispatch |
| `backends/metal/` | 2 | 6,807 | Objective-C++ `metal_backend.mm` (NoCopy slabs, batched graphs, `end_graph_async`) + `arod_kernels.metal` (`3,681`-line generated string header excluded from LOC) |
| `backends/hexagon_htp/` | 6 | 4,847 | 9-RPC FastRPC `htp_ops.idl`, `htp_protocol.h` VTCM/HVX LUT descriptors, AArch64 stub, Hexagon v73/v79 skeleton, host `HTP_SIM`, Android build script |
| `cli/` (Rust) | 10 | 9,723 | `7,212` src (`ffi`, `inspect`, `run`, `serve`, `bench`, `sampler`, `tokenizer`) + `2,511` integration tests; compiles to `2.06 MiB` release binary |
| `tools/` (Python) | 9 | 14,509 | `11,378` src (`arod_writer.py`, `convert_hf.py` streaming converter, `quantize.py`, `coact_profile.py`, `dump_golden.py`) + `3,131` pytest suites |
| `tests/` & `benchmarks/` | 17 | 14,031 | `11,043` C++/Python parity, `malloc_logger` zero-alloc, and HTTP/SSE tests + `2,988` `stream_bw`, kernel, E2E `llama-bench`, and Android HIL harnesses |

### Exact `.arod` v1 wire layout

Every model lives in a single little-endian `.arod` v1 file ([`include/arod/arod_format.h`](https://github.com/richardyliu/arod/blob/main/include/arod/arod_format.h#L10-L201)). The file keeps small resident weights and large cold experts apart, in two 4096-byte page-aligned regions:

1. `HOT_RAM` region (`header.hot_region_off`, 4096B aligned): token embeddings, attention/ShortConv/DeltaNet weights, norms, MoE routers, shared experts, optional Prerouters, and optional Recover-LoRA adapters. Mapped once with `mmap(..., MAP_PRIVATE)` on CPU and shared directly with Apple Metal via `newBufferWithBytesNoCopy:` without a copy.
2. `COLD_FLASH` region (`header.cold_region_off`, 4096B aligned): cold MoE experts (`COLD_FLASH_EXPERT`) or co-activation-repacked FFN clusters (`COLD_FLASH_SPARSE`). Every tensor starts on a 4096B disk block boundary so worker threads can issue direct `F_NOCACHE` `pread` calls without polluting the OS page cache.

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-arod/fig1_arod_binary_layout.svg" alt="Binary Wire Layout: .arod v1 4KB-Aligned Container and Asymmetric 2-Bit Q2_LUT Tile" loading="lazy" decoding="async" />
  </div>
  <figcaption>Binary Wire Layout: .arod v1 4KB-Aligned Container and Asymmetric 2-Bit Q2_LUT Tile</figcaption>
</figure>

Two format decisions paid off repeatedly across eight milestones:
- Forward-compatible 256-byte header (`AROD_STATIC_ASSERT` checked on every field offset). Bytes `[128..255]` started as zeroed `reserved[128]` in `M0`. Adding LFM2 ShortConv (`conv_l_cache`, `conv_flags`) in `M6` and Qwen3.5 Gated DeltaNet + Recover-LoRA + Prerouter (`deltanet_*`, `lora_rank`, `prerouter_dim`, `lora_alpha`, `d_shared_ff`) in `M8` carved bytes `[128..151]` out of `reserved[]` without breaking any `M0` to `M5` `.arod` file.
- 64-byte aligned auxiliary scale buffers alongside 4KB-aligned quantized payloads, allowing `Q4_TILE`, `Q4_LUT`, and asymmetric 2-bit `Q2_LUT` to share the same 160-byte `arod_tensor_entry_t` directory format.

### Eight engineering invariants

1. Zero hot-path heap allocations (`decode_heap_allocs == 0`). All scratch activations, router buffers, CSR prefill tables, and rollback snapshots are bump-allocated once inside a 16KB-aligned static `Arena` at engine creation. In [`tests/test_arena_mmap.cpp`](https://github.com/richardyliu/arod/blob/main/tests/test_arena_mmap.cpp#L47-L143), I intercept both C++ `operator new` and raw C `malloc`/`calloc`/`realloc`/`posix_memalign` via Apple's `<malloc/malloc.h>` `malloc_logger` hook. Writing that test caught one real bug: touching a C++ `thread_local` variable inside `arod_malloc_logger` can trigger macOS TLV allocation and recurse straight back into `malloc`. The monitor uses plain `std::atomic` counters and a raw `pthread_self()` check instead.
2. Golden-tensor parity before timing. Every operator (`rmsnorm`, `rope`, `swiglu`, `softmax`, `attention`, `matmul`, `short_conv1d`, `deltanet_*`, `dequant_row`, `recover_lora`, `prerouter`) is verified against PyTorch FP32 `.gbin` fixtures generated by [`tools/dump_golden.py`](https://github.com/richardyliu/arod/blob/main/tools/dump_golden.py) across all four backends before any speedup is accepted.
3. Strict compiler and sanitizer hygiene. Every C/C++ target builds with `-Wall -Wextra -Werror -fno-exceptions -fno-rtti`, every Rust crate passes `cargo clippy --all-targets -- -D warnings`, and every milestone passes full AddressSanitizer + UndefinedBehaviorSanitizer suites (`9/9` C++ suites, `0` findings).
4. Single-variable optimization log (`OPTIMIZATION_LOG.md`). Every tuning experiment (`EXP-000` to `EXP-024`) changes one hypothesis at a time, runs at least 2 warmups and 3 to 5 timed runs, reports medians, and logs `REVERT`s alongside `KEEP`s.
5. Bit-exact determinism across offloading and speculative rollback. Async NVMe MoE, Expert-Grouped Prefill, Learned Prerouter, and Speculative Decoding must produce `0.000e+00` drift (or `100%` greedy token identity) relative to synchronous full-RAM execution.
6. Opt-in features cost nothing when off. Turning off speculative decoding (`enable_speculative = 0`), Recover-LoRA (`enable_lora = 0`), or Prerouter (`enable_prerouter = 0`) allocates `0 B` and adds `0%` latency overhead.
7. Hard binary size caps and compile-time pruning. `make check-size` fails CI if `build/libarod.a` exceeds `750 KiB` (currently `671.41 KiB`) or `cli/target/release/arod` exceeds `2.50 MiB` (`2.06 MiB`). `ENABLE_METAL=0`, `ENABLE_HTP_SIM=0`, and `ENABLE_SPEC=0` must compile and pass tests cleanly.
8. Explicit power-state and host-baseline disclosure. When later benchmark sessions (`M6.5`, `M7`, `M8`) ran on battery power, I re-measured `stream_bw` and ran same-host A/B checks against prior commits, so battery numbers were never compared with AC numbers.

---

<h2 id="cpu-roofline">3. ARM64 CPU roofline, tile quantization, and T-MAC <code>vqtbl1q</code> LUTs (<code>M0–M2</code>)</h2>

Before writing any SIMD kernel, `M0` established the host memory bandwidth ceiling with [`benchmarks/stream_bw.cpp`](https://github.com/richardyliu/arod/blob/main/benchmarks/stream_bw.cpp) over a `384 MiB` working set (`> 8×` Apple M4 Max SLC, 4KB page-aligned, parallel first-touch, median of 5 runs):

| Threads (`stream_bw`) | Read (GB/s) | Copy (GB/s) | Scale (GB/s) | Add (GB/s) | Triad (GB/s) | Observation |
| :---: | ---: | ---: | ---: | ---: | ---: | :--- |
| `-t 1` | `72.32` | `107.54` | `118.60` | `127.52` | `125.30` | Single P-core baseline |
| `-t 8` | `239.16` | `310.78` | `305.34` | `284.38` | `284.87` | 8 P-cores near saturation |
| `-t 10` | `268.53` | `312.74` | `307.93` | `285.70` | `285.05` | Optimal CPU DRAM ceiling (all 10 P-cores) |
| `-t 14` | `175.75` | `152.40` | `194.37` | `243.66` | `258.46` | 10P + 4E static split suffers E-core stragglers |

The `-t 14` row was the first thing this project taught me: statically sharding work across all 14 logical cores cuts Copy bandwidth in half (`312.74 → 152.40 GB/s`) because the 10 P-cores stall at the barrier waiting on 4 slower E-cores. Pinning Arod's default CPU thread count on this host to `10` P-cores set my 100% roofline target at `285.05 GB/s` Triad (`65%` M2 gate = `185.28 GB/s`).

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-arod/fig2_cpu_roofline_and_evolution.svg" alt="Apple M4 Max CPU DRAM Ceiling, Kernel Tuning, and Qwen2.5-0.5B Q4 Metal Evolution" loading="lazy" decoding="async" />
  </div>
  <figcaption>Apple M4 Max CPU DRAM Ceiling, Kernel Tuning, and Qwen2.5-0.5B Q4 Metal Evolution</figcaption>
</figure>

### Single-variable kernel tuning (`EXP-002` through `EXP-006`)

Starting from the `M1` scalar reference (`bench_dense_fp16` at `18.34 tok/s`, `fp16_gemv` at `1.83 GB/s`), `M2` implemented two 4-bit weight formats:
- `AROD_DTYPE_Q4_TILE`: `16×32` tile-aligned W4A8/W4A16 weights targeting ARM `dotprod` (`vdotq_s32`) for `M=1` GEMV and ARM `i8mm` (`vmmlaq_s32`) for `M>1` prefill GEMM ([`kernels/neon_gemv.cpp`](https://github.com/richardyliu/arod/blob/main/kernels/neon_gemv.cpp), [`kernels/neon_gemm.cpp`](https://github.com/richardyliu/arod/blob/main/kernels/neon_gemm.cpp)).
- `AROD_DTYPE_Q4_LUT`: T-MAC style multiply-free bit-plane LUT matmul using ARM NEON `vqtbl1q_s8` ([`kernels/neon_lut.cpp`](https://github.com/richardyliu/arod/blob/main/kernels/neon_lut.cpp)).

The untuned `EXP-002` baseline already pushed `Q4_TILE GEMV` to `228.80 GB/s` (`80.3%` Triad), but `Q4_LUT GEMV` lagged at `148.27 GB/s` (`52.0%` Triad) and `Q4_TILE GEMM` sat at `739.77 GFLOPS`. Four single-variable experiments followed. Three closed the gap, and I reverted one that would have regressed `FP16 GEMV`:

1. `EXP-003` (`KEEP`, NEON LUT construction): Profiling `Q4_LUT` showed `~25 µs` per matmul spent in scalar `lrintf` while building the 16-entry activation lookup tables. Vectorizing `build_tmac_luts_chunk` with `vcvtnq_s32_f32` + `vqmovn` lifted `16384×4096` `Q4_LUT GEMV` from `148.27 → 161.97 GB/s` (`+9.2%`) and lifted `bench_dense_q4_lut` E2E decode by `+33.9%` (`2,019.5 → 2,704.5 tok/s`).
2. `EXP-004` (`KEEP`, 13-bit split LUT + binary-tree reduction): Replacing the 7-deep `vaddw_s8` widening chain in [`kernels/neon_lut.cpp`](https://github.com/richardyliu/arod/blob/main/kernels/neon_lut.cpp#L316-L365) with streamed 16-byte loads and an overflow-free pairwise `vaddq_s8` binary tree freed 6 index registers and pushed `Q4_LUT GEMV` to `187.02 GB/s` (`190.92 GB/s` at `32768×4096`, `65.6%–67.0%` Triad). Both `Q4_TILE` and `Q4_LUT` now cleared the `65%` ceiling independently.

```cpp
// kernels/neon_lut.cpp (lines 321-354, trimmed): streamed 16B loads + pairwise int8 tree
const uint8x16_t r0  = vld1q_u8(pptr + 0);
const uint8x16_t i0  = vandq_u8(r0, mask_0f);
const uint8x16_t i1  = vshrq_n_u8(r0, 4);
const int8x16_t  h01 = vaddq_s8(vqtbl1q_s8(lh0, i0), vqtbl1q_s8(lh1, i1));
const int8x16_t  l01 = vaddq_s8(vqtbl1q_s8(ll0, i0), vqtbl1q_s8(ll1, i1));

const uint8x16_t r1  = vld1q_u8(pptr + 16);
const uint8x16_t i2  = vandq_u8(r1, mask_0f);
const uint8x16_t i3  = vshrq_n_u8(r1, 4);
const int8x16_t  h23 = vaddq_s8(vqtbl1q_s8(lh2, i2), vqtbl1q_s8(lh3, i3));
const int8x16_t  l23 = vaddq_s8(vqtbl1q_s8(ll2, i2), vqtbl1q_s8(ll3, i3));

int16x8_t ah_lo = vaddl_s8(vget_low_s8(h01), vget_low_s8(h23));
int16x8_t ah_hi = vaddl_high_s8(h01, h23);
```

3. `EXP-005` (`REVERT`, 8-row `FP16 GEMV` tiling): Increasing `gemv_f16_band` register N-tiling from 4 rows (2 accumulators/row) to 8 rows (1 accumulator/row) to halve activation vector loads was flat on `16384×4096` (`233.34 → 233.73 GB/s`) and regressed `4096²` stability (`234.61 → 233.65 GB/s`, tail drop `178.87 GB/s`). Four rows already saturated M4 Max read bandwidth (`82.5%` Triad); 8 concurrent streams per core with single accumulators hurt latency hiding.
4. `EXP-006` (`KEEP`, 8-row `i8mm` Prefill GEMM): Expanding `vmmlaq_s32` M-blocking from 2 rows to 8 rows (4 `m`-pairs) with pre-packed `2×8` activation tiles cut weight unpacks and thread-pool barriers 4×, lifting `128×4096×4096` `Q4_TILE GEMM` by `+64.1%` (`739.77 → 1,213.65 GFLOPS`, `1.30×` faster than `fp16_gemm` at `934.9 GFLOPS`), with `Q4_TILE GEMV` reaching `243.00 GB/s` (`85.2%` Triad, `90.5%` Read) and `bench_dense_q4_tile` decode hitting `3,387.11 tok/s` (`184.5×` over `M1` scalar FP16, Q4 PPL delta `+0.0214`).

---

<h2 id="post-m5-audit">4. The post-M5 audit: fixing Metal, <code>lm_head</code>, and a 19.9× decode gap (<code>M4–M6</code>)</h2>

By the end of `M5`, Arod had a working C++20 runtime, a Rust CLI and OpenAI SSE gateway, a host-verified Qualcomm Hexagon HTP simulator (`5,169` checks), and an Apple Metal backend that beat `CPU_SIMD` by `3.63×–13.95×` on long-prompt prefill. On `Qwen2.5-0.5B-Instruct`, `CPU_SIMD` FP16 even beat `llama.cpp` FP16 by `3.39×` at `-t 1` and `1.21×` at `-t 10`.

Then I audited Arod against `llama.cpp` on the paths local desktop apps depend on: quantized Q4 weights, Metal decode, and real-world agent sidecars like Lavania. The results:

| Metric on `Qwen2.5-0.5B-Instruct` (post-M5 audit) | Arod `Q4_TILE` (`M5`) | `llama.cpp Q4_0` | Ratio | Root cause found in code |
| :--- | ---: | ---: | :---: | :--- |
| CPU Prefill (`p=128`, `-t 10`) | `504–773 tok/s` | `2,370 tok/s` | `0.33×` | Scalar online-softmax CPU attention; no prefill attention GEMM |
| CPU Decode (`p=128`, `-t 10`) | `288–319 tok/s` | `386–395 tok/s` | `0.73×–0.83×` | `tok_embeddings` kept FP16 (`272.3 MB` = 57% of file), streamed every token |
| Pure Metal Prefill (`p=512`) | `2,528 tok/s` | `12,822 tok/s` | `0.20×` | Small `32×32` GEMM tiles + per-op command-buffer submission |
| Pure Metal Decode (`p=512`) | `18.5 tok/s` | `409.3 tok/s` | `0.05×` | Separate `MTLCommandBuffer` + `waitUntilCompleted` on every op (~240 syncs/tok) |
| Metal Peak RSS (`p=512`) | `1,168 MiB` | `555 MiB` | `2.10×` | Weights copied via `newBufferWithLength` + `memcpy` instead of `NoCopy` mmap |

That audit set the agenda for `M6`:

### Fix 1 (`EXP-011`): quantizing `lm_head` (`+24.3%` CPU decode)
In `M3`, `convert_hf.py` marked tied `tok_embeddings.weight` as `quantizable=False`, leaving `151,936 × 896 × 2 B = 272.3 MB` in FP16. On every decode step, the CPU read `272.3 MB` just for the vocabulary projection (57% of the model). Emitting a quantized `lm_head.weight` (`AROD_FLAG_QUANTIZED_LM_HEAD`) cut that read to `73 MB`, lifting `Qwen2.5-0.5B` `Q4_TILE` CPU decode from `298.27 → 370.63 tok/s` (`+24.3%`, `88.9%` of `llama.cpp Q4_0` at `-33.5%` lower RSS) with an isolated `lm_head` calibration PPL delta of `+0.1166`.

### Fix 2 (`EXP-012`): zero-copy `NoCopy` unified memory and single-`MTLCommandBuffer` batched graphs
In [`backends/metal/metal_backend.mm`](https://github.com/richardyliu/arod/blob/main/backends/metal/metal_backend.mm#L1117-L1135), I replaced `newBufferWithLength` + `memcpy` with 16KB-aligned `newBufferWithBytesNoCopy:` slab registration directly over the `mmap`'d `.arod` weights, static Arena, and KV cache, and added `begin_graph()` / `end_graph()` (`GraphGuard`) so an entire forward pass encodes into a single `MTLCommandBuffer` with one sync at the end.

The effect on `Qwen2.5-0.5B`:
- Metal Peak RSS dropped `-41.2%` to `-47.3%` (`FP16` fell from `2,147–2,233 MiB` to `1,176.8 MiB`, lower than `llama.cpp -ngl 99` at `1,343–1,384 MiB`; `Q4_TILE` fell from `1,168–1,254 MiB` to `686.6 MiB`).
- Metal prefill rose `1.52×–1.94×` (`FP16` `2,934 → 5,700 tok/s`).
- Short-context pure Metal decode rose `16.1×` (`18.5 → 298.09 tok/s` at `p=16`).

### Fix 3 (`EXP-014`): long-context Metal decode still fell to `26.9 tok/s`
`EXP-012` looked fixed at `p=16`, but pure Metal decode still dropped sharply as context grew: `188.9 tok/s` at `p=128`, `85.6 tok/s` at `p=512`, `49.3 tok/s` at `p=1024`, and `26.9 tok/s` at `p=2048`.

Profiling pointed to `attention_generic_kernel`: for `q_len == 1`, it launched only 1 simdgroup per query head, looped serially over every KV position `j`, and re-scanned `K` twice across `d_chunk` for `d_head = 64`. That added `~16.6 ms` per 1,000 KV tokens.

In [`backends/metal/shaders/arod_kernels.metal`](https://github.com/richardyliu/arod/blob/main/backends/metal/shaders/arod_kernels.metal#L2276-L2377), I wrote a dedicated `attention_decode_kernel` that launches up to 16 simdgroups (512 threads) per head, partitions KV positions `j = sg_id; j < attend_len; j += n_sg` with zero in-loop barriers, uses coalesced `packed_float2`/`packed_float4` loads (`1` load = entire 256B/512B head), and performs a single threadgroup online-softmax merge barrier at the end:

```metal
// backends/metal/shaders/arod_kernels.metal (lines 2319-2353, trimmed)
for (uint j = sg_id; j < attend_len; j += n_sg) {
    const ulong  kv_idx = ulong(j) * kv_stride2 + kv_head_lane2;
    const float2 k2     = float2(K2[kv_idx]);
    const float  score  = simd_sum(fma(q2.x, k2.x, q2.y * k2.y)) * p.scale;

    float exp_scale = 1.0f, w = 1.0f;
    if (score > m_sg) {
        exp_scale = (l_sg == 0.0f) ? 0.0f : exp(m_sg - score);
        l_sg      = l_sg * exp_scale + 1.0f;
        m_sg      = score;
    } else {
        w = exp(score - m_sg);
        l_sg += w;
    }
    acc2 = fma(float2(w), float2(V2[kv_idx]), acc2 * exp_scale);
}
if (lane == 0u) { sg_m[sg_id] = m_sg; sg_l[sg_id] = l_sg; }
smem[sg_id * 64u + lane * 2u]      = acc2.x;
smem[sg_id * 64u + lane * 2u + 1u] = acc2.y;
threadgroup_barrier(mem_flags::mem_threadgroup); // single merge barrier per head
```

That kernel lifted pure Metal decode `4.30×–9.84×` over `EXP-012` (`10.89×–21.36×` over `M4a`/`M5`):

| Model & Prompt (`n=64`) | `M4a`/`M5` Metal Decode | `EXP-012` Batched | `EXP-014` 16-SG Decode | Speedup vs `M5` | vs `llama.cpp -ngl 99` |
| :--- | ---: | ---: | ---: | :---: | :---: |
| `Qwen2.5-0.5B Q4_TILE+QLM` (`p=512`) | `18.50 tok/s` | `85.62 tok/s` | `368.50 tok/s` | `19.92×` | `91.7%` (`402.00`) |
| `Qwen2.5-0.5B Q4_TILE+QLM` (`p=1024`) | `15.76 tok/s` | `49.25 tok/s` | `304.79 tok/s` | `19.34×` | `76.1%` (`400.49`) |
| `Qwen2.5-0.5B Q4_TILE+QLM` (`p=2048`) | `12.41 tok/s` | `26.93 tok/s` | `265.07 tok/s` | `21.36×` | `66.2%` (`400.28`) |
| `LFM2-350M Q4_TILE+QLM` (`p=128`) | — | `444.39 tok/s` | `600.48 tok/s` | — | `96.0%` (`625.53`) |
| `LFM2-350M Q4_TILE+QLM` (`p=512`) | — | `270.71 tok/s` | `642.75 tok/s` | — | `98.6%` (`651.82`) |

---

<h2 id="rss-hardening">5. Fixing the <code>3.43 GiB</code> RSS spike and storing tied Q4 embeddings as one tensor (<code>M6.5</code>)</h2>

Right after `M6` passed CI, running `arod bench lfm2-350m_q4_tile_qlm.arod -p 64 -n 32` without `--max-seq-len` reported an OS peak RSS of `3.43 GiB` (`3,512 MiB`) for a `350M` model.

Two bugs combined to cause it:
1. `LFM2-350M` declares `header.max_seq_len = 128000` in HuggingFace `config.json`. `KVCache::init()` allocated the entire 128K slab with `posix_memalign` and immediately called `memset(..., 0, alloc_bytes)`, faulting every physical page into DRAM even for a 64-token prompt.
2. `EXP-011`'s `--quantize-lm-head` kept a full FP16 `tok_embeddings.weight` alongside the new quantized `lm_head.weight`, which grew `Qwen2.5-0.5B` to `525.5 MiB` (vs `408.9 MiB` GGUF) and `LFM2-350M` to `318.4 MiB` (vs `209.1 MiB` GGUF).

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-arod/fig3_memory_rss_and_llama_parity.svg" alt="RSS Collapse via Demand-Paged KV, Tied Q4 & Q2_LUT, and Real-Model Decode Parity vs llama.cpp" loading="lazy" decoding="async" />
  </div>
  <figcaption>RSS Collapse via Demand-Paged KV, Tied Q4 & Q2_LUT, and Real-Model Decode Parity vs llama.cpp</figcaption>
</figure>

`M6.5` fixed both:

### Demand-paged anonymous `mmap` KV cache (`EXP-015`)
In [`core/kv_cache.cpp`](https://github.com/richardyliu/arod/blob/main/core/kv_cache.cpp#L202-L217), I replaced `posix_memalign` + `memset` with `mmap(nullptr, alloc_bytes, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0)`. Anonymous `mmap` is guaranteed 16KB-aligned on Apple Silicon (satisfying Metal's `newBufferWithBytesNoCopy:` alignment requirement), returns OS zero pages lazily on first touch, and leaves untouched 128K tail pages unallocated in physical RAM. `KVCache::reset()` resets `seq_len_ = 0` in `O(1)` without touching tail pages and preserves bit-exact `0.0e+00` multi-sequence isolation. I also added CLI defaults (`min(header.max_seq_len, 4096)` for `run`/`serve`) while keeping explicit `--max-seq-len 128000` cheap:
- `test_arena_mmap` (`KV-128K-DEMAND-PAGE`): a `1.46 GiB` virtual 128K sparse KV reservation commits `+0.00 MiB` at init and `+0.03 MiB` after a 16-token write + `reset()`.
- `LFM2-350M` default `arod bench` RSS dropped `3.43 GiB → 245.25 MiB` (`-93.0%`).
- Even with an explicit `--max-seq-len 128000`, CPU RSS stayed `245.73 MiB` (`-93.0%`) and Metal RSS stayed `388.23 MiB` (`-88.9%`, `678.17 tok/s` decode).

### Single-tensor tied-Q4 embeddings (`EXP-016`)
`convert_hf.py` no longer keeps a duplicate FP16 embedding table. It stores `tok_embeddings.weight` once in `Q4_TILE` or `Q4_LUT` with `AROD_FLAG_TIED_EMBEDDINGS` set. Embedding lookup uses an `O(1)` zero-alloc NEON single-row dequantizer (`dequant_row_q4_{tile,lut}`, `0.17 µs/token`, verified `0.000e+00` bit-exact across 14 `.gbin` fixtures plus a non-aligned `d_model=77` edge case), and the `lm_head` matmul reads the same tensor. For legacy `_qlm` files, skipping `madvise(MADV_WILLNEED)` on the unused FP16 embedding table still cut RSS by `-29.9%` to `-45.3%`.

The result on isolated `/usr/bin/time -l` runs (`n=64`; note `EXP-016` ran on 82% battery where `stream_bw` Triad was `242.84 GB/s` vs `285.05 GB/s` AC, so a same-host A/B against `M6` was the check, and it showed `+0.3%` to `+0.5%`, with no regression):

| Model & Engine | Variant | File Size | `p=128` Decode | Isolated OS Peak RSS | vs `llama.cpp` RSS | Isolated PPL Delta vs `_qlm` |
| :--- | :--- | ---: | ---: | ---: | :---: | :---: |
| `LFM2-350M` Arod CPU (`-t 10`) | `Q4_TILE_TIED` | `190.4 MiB` (`< GGUF 209.1`) | `612.81 tok/s` | `246.67 MiB` | `-54.2%` (`538.3`) | `+0.0447` |
| `LFM2-350M` Arod Metal | `Q4_TILE_TIED` | `190.4 MiB` | `671.22 tok/s` (`99.9%` `llama`) | `387.70 MiB` | `+18.2%` (`328.1`) | `+0.0447` |
| `Qwen2.5-0.5B` Arod CPU (`-t 10`) | `Q4_TILE_TIED` | `265.8 MiB` (`-35.0%` GGUF) | `407.31 tok/s` (`98.5%` `llama`) | `316.69 MiB` | `-63.9%` (`876.3`) | `+0.0165` |
| `Qwen2.5-0.5B` Arod Metal | `Q4_TILE_TIED` | `265.8 MiB` | `396.06 tok/s` (`91.6%` `llama`) | `439.94 MiB` | `-21.5%` (`560.78`) | `+0.0165` |

---

<h2 id="hybrid-models">6. Hybrid architectures across all four backends: LFM2 ShortConv and Qwen3.5 Gated DeltaNet (<code>M6</code> + <code>M8</code>)</h2>

A recurring bottleneck in long-context on-device inference is KV cache growth. Two recent edge-native model families replace most attention layers with `O(1)`-state linear or convolutional mixers:
- Liquid AI `LFM2` / `LFM2.5` (`AROD_ARCH_LFM2_{DENSE,MOE,ENCODER}`): interleaves gated `ShortConv1D` layers (`L_cache = 3` or `4`) with GQA layers (`10:6` in `LFM2-350M`, `3:1` in larger variants), plus a bidirectional encoder variant (`arod_engine_embed()`).
- `Qwen3.5` / `Edge0` (`AROD_ARCH_QWEN35_{MOE,DENSE}`): interleaves 30 `Gated DeltaNet` linear-attention layers with 10 `Output-Gated GQA` layers (`o *= sigmoid(gate)` before `wo`), uses `1.0 + weight` zero-centered RMSNorms (baked into weights offline during conversion by [`tools/convert_hf.py`](https://github.com/richardyliu/arod/blob/main/tools/convert_hf.py) for zero runtime overhead), and supports optional unmerged `HOT_RAM` Recover-LoRA adapters (`y += (alpha/r) * B(A(x))`).

### Sparse hybrid caches and O(1) state

[`core/kv_cache.cpp`](https://github.com/richardyliu/arod/blob/main/core/kv_cache.cpp) builds a compact `layer_to_kv_slot[]` table from `model.layer_types` (`AROD_FLAG_HYBRID_LAYER_MAP`) and allocates `0 B` of KV cache for `SHORT_CONV` and `GATED_DELTANET` layers:
- `LFM2-350M` (`10` ShortConv + `6` GQA, `max_seq=4096`): KV cache shrinks `-62.5%` (`131,072 → 49,152 KiB`), while `ConvStateCache` takes `80 KiB` total regardless of context length.
- `Qwen3.5-35B-A3B` (`30` DeltaNet + `10` GQA, `max_seq=4096`): KV cache shrinks `-75.0%` (`320 MiB → 80.00 MiB` FP16, or `40.62 MiB` Q8), while `DeltaNetStateCache` ([`core/deltanet_cache.cpp`](https://github.com/richardyliu/arod/blob/main/core/deltanet_cache.cpp)) holds a fixed `62.81 MiB` FP32 recurrent state across all 30 layers.

For each Gated DeltaNet head `h` with recurrent matrix state <strong>S</strong><sub><em>t</em></sub> ∈ ℝ<sup><em>d<sub>h</sub></em> × <em>d<sub>h</sub></em></sup>, decay <em>g<sub>t</sub></em> = exp(−exp(<em>A</em><sub>log</sub>) · softplus(<em>a<sub>t</sub></em> + <em>dt</em><sub>bias</sub>)), update gate <em>β<sub>t</sub></em> = <em>σ</em>(<em>b<sub>t</sub></em>), and L2-normalized query/key vectors <strong>q</strong><sub><em>t</em></sub>, <strong>k</strong><sub><em>t</em></sub>:

<div class="equation"><math display="block" xmlns="http://www.w3.org/1998/Math/MathML"><msub><mi mathvariant="bold">S</mi><mi>t</mi></msub><mo>=</mo><msub><mi>g</mi><mi>t</mi></msub><msub><mi mathvariant="bold">S</mi><mrow><mi>t</mi><mo>−</mo><mn>1</mn></mrow></msub><mo>+</mo><msub><mi>β</mi><mi>t</mi></msub><mo>(</mo><msub><mi mathvariant="bold">v</mi><mi>t</mi></msub><mo>−</mo><msub><mi>g</mi><mi>t</mi></msub><msub><mi mathvariant="bold">S</mi><mrow><mi>t</mi><mo>−</mo><mn>1</mn></mrow></msub><msub><mi mathvariant="bold">k</mi><mi>t</mi></msub><mo>)</mo><msubsup><mi mathvariant="bold">k</mi><mi>t</mi><mo>⊤</mo></msubsup><mo>,</mo><mspace width="1.5em"/><msub><mi mathvariant="bold">o</mi><mi>t</mi></msub><mo>=</mo><msub><mi mathvariant="bold">S</mi><mi>t</mi></msub><msub><mi mathvariant="bold">q</mi><mi>t</mi></msub></math></div>

I implemented `short_conv1d`, `deltanet_conv_silu`, `deltanet_step`, `gated_rmsnorm_silu`, `sigmoid_mul_inplace`, and `axpy_inplace` across all four backends (`CPU_REF`, NEON `vld4` + head-parallel `CPU_SIMD` in [`kernels/neon_deltanet.cpp`](https://github.com/richardyliu/arod/blob/main/kernels/neon_deltanet.cpp), native 1-threadgroup-per-head MSL `deltanet_step_kernel` in [`backends/metal/shaders/arod_kernels.metal`](https://github.com/richardyliu/arod/blob/main/backends/metal/shaders/arod_kernels.metal#L3380) with zero CPU↔GPU sync, and VTCM-staged `HTP_SIM`). Across all 4 backends:
- `88/88` `short_conv1d` `.gbin` fixtures passed (`FP32 <= 7.63e-6`, `FP16 <= 1.53e-5`, `state_out abs = 0.000e+00`, `cos = 1.00000000`).
- `34/34` `M8` DeltaNet, Output-Gated GQA, Recover-LoRA, and Prerouter `.gbin` fixtures passed (`FP32 <= 2.86e-6`, `FP16 <= 2.38e-6`, `cos = 1.00000000`).
- Real `LiquidAI/LFM2-350M` matched PyTorch FP32 with `cos_sim = 1.00000000` (`12/12` exact greedy tokens), hitting `617.09 tok/s` CPU (`1.01×` faster than `llama.cpp Q4_0` at `-22.4%` RSS) and `642.75–671.22 tok/s` Metal (`98.6%–99.9%` of `llama -ngl 99`).
- Recover-LoRA overhead when absent or disabled (`--no-lora`): `lfm2-350m_q4_tile_tied` ran at `611.77` vs `609.23 tok/s` and `246.75` vs `246.73 MiB` (`0 B` and `0%` overhead).

---

<h2 id="metal-q2-spec">7. High-occupancy Metal prefill, 2-bit <code>Q2_LUT</code>, and lossless speculative decoding (<code>M7</code>)</h2>

Even after `M6.5` closed the decode and RSS gaps, Metal prefill (`4,330–6,096 tok/s`) was still roughly `0.36×` of `llama.cpp -ngl 99` (`11.6k–16.6k tok/s`). `M7` worked on prefill occupancy, 2-bit weight footprints, and zero-weight speculative decoding.

### High-occupancy `64x64x32` Metal prefill GEMM and `attention_flash_mma64` (`EXP-017`)
My earlier Metal prefill kernels used small tiles and high threadgroup shared memory, limiting GPU occupancy on Apple Silicon. Replacing them with `64x64x32` (`10 KiB` smem) and `32x64x32` (`7.5 KiB` smem) `simdgroup_half8x8` FP32-accumulating GEMMs plus a `simdgroup_half8x8` FlashAttention kernel (`attention_flash_mma64_kernel`) doubled GPU occupancy and raised prefill `1.79×–2.32×`.

`EXP-017` verification caught one bug: the initial dispatch predicate skipped `attention_flash_mma64_kernel` when `k_cache->dtype == FP32`, causing `p=2048` prefill to fall back to the old scalar path and regress to `2,500 tok/s`. Fixing the dispatch condition to `k_cache->dtype != FP32 || (q_len >= 128 && is_causal)` restored full speed across every prompt length:

| Model (Apple Metal, `-t 10 -n 64`) | Prompt | `M6.5` Prefill | `M7` / `M8` Prefill | Speedup | `llama -ngl 99` | Arod / `llama` | OS Peak RSS vs `llama` |
| :--- | ---: | ---: | ---: | :---: | ---: | :---: | :--- |
| `Qwen2.5-0.5B FP16` | `p=512 / 1024 / 2048` | `5,708 / 5,722 / 5,381` | `10,238 / 10,373 / 9,877` | `1.79×–1.84×` | `12,869 / 12,122 / 11,102` | `79.6%–89.0%` | `1,117.7 MiB` (`-16%..-18%`) |
| `Qwen2.5-0.5B Q4_TIED` | `p=512 / 1024 / 2048` | `4,480 / 4,331 / 4,330` | `10,052 / 10,517 / 9,795` | `2.15×–2.43×` | `11,831 / 11,985 / 11,591` | `81.3%–87.7%` | `440.9 MiB` (`-19%..-23%`) |
| `LFM2-350M Q4_TIED` | `p=512 / 1024` | `5,821 / 6,096` | `13,414 / 14,043` | `2.19×–2.30×` | `16,611 / 16,303` | `76.7%–86.1%` | `388.7 MiB` (`330–342`) |

### Asymmetric 2-bit `Q2_LUT` (`EXP-018`) and its RTN quality problem
`AROD_DTYPE_Q2_LUT` packs `16×32` weight tiles into `128 B` (two 64-byte bit-planes `b0`, `b1`) plus `64 B` of coalesced FP16 `(scale, zero)` per group (`~0.3125 B/param` at `g=64`, `-44.4%` vs `Q4_TILE`), using the exact identity:

<div class="equation"><math display="block" xmlns="http://www.w3.org/1998/Math/MathML"><msub><mtext>dot</mtext><mi>g</mi></msub><mo>=</mo><mtext>scale</mtext><mo>·</mo><mo>(</mo><mo>⟨</mo><msub><mi mathvariant="bold">a</mi><mi>g</mi></msub><mo>,</mo><msub><mi mathvariant="bold">b</mi><mn>0</mn></msub><mo>⟩</mo><mo>+</mo><mn>2</mn><mo>⟨</mo><msub><mi mathvariant="bold">a</mi><mi>g</mi></msub><mo>,</mo><msub><mi mathvariant="bold">b</mi><mn>1</mn></msub><mo>⟩</mo><mo>)</mo><mo>+</mo><mtext>zero</mtext><mo>·</mo><munder><mo>∑</mo><mi>k</mi></munder><msub><mi>a</mi><mrow><mi>g</mi><mo>,</mo><mi>k</mi></mrow></msub></math></div>

Cutting the T-MAC lookup from 4 bit-planes to 2 and shrinking DRAM traffic by ~44% makes `Q2_LUT` faster than `Q4_TILE` on large GEMVs: `1.57×` faster on CPU (`16384×4096`: `0.198 ms` vs `0.311 ms`; `2.75×` at `4096²`) and `2.12×` faster on Metal (`0.315 ms` vs `0.669 ms`). On real models with `--embed-dtype auto` (keeping tied embeddings `Q4_TILE`), `LFM2-350M` shrinks to `121.91 MiB` (`320.12 MiB` Metal RSS, below `llama.cpp`'s `329.84 MiB`, `13,075 tok/s` prefill / `553.8 tok/s` decode) and `Qwen2.5-0.5B` shrinks to `180.52 MiB` (`355.61 MiB` Metal RSS, `-34.6%` vs `llama.cpp`).

The problem is that my offline converter currently applies naive round-to-nearest (RTN) 2-bit quantization. While every backend matches the quantized reference within `<= 2.41e-4` (`32/32` exact on synthetic models), RTN 2-bit post-training quantization causes severe perplexity degradation on tiny `0.35B–0.5B` models. For now, `Q2_LUT` is a kernel and container primitive waiting for QAT-trained 2-bit weights, Hessian-calibrated PTQ, or cold MoE experts paired with Recover-LoRA. It cannot replace 4-bit RTN on sub-1B dense models for free.

### Lossless speculative decoding (`EXP-019`): where it wins and where it loses
[`core/speculative.cpp`](https://github.com/richardyliu/arod/blob/main/core/speculative.cpp) implements two opt-in speculative modes behind `arod_engine_verify_batch` and `arod_engine_decode_speculative`:
- Mode 1 (Prompt Lookup): matches trailing `n`-grams against a static `<= 256 KiB` history ring buffer (`0` extra model weights, `0` extra RAM).
- Mode 2 (Draft Model): pairs a smaller draft `.arod` engine with the target engine.

The tricky part on hybrid models is bit-exact rollback. Standard Transformers only need `KVCache::truncate(new_len)`. Hybrid `LFM2` and `Qwen3.5` models mutate recurrent `ConvStateCache` and `DeltaNetStateCache` on every verified token. Saving a pre-step snapshot and replaying only accepted tokens (`ConvStateCache::rollback_from_bcx` and `replay_deltanet_from_capture()`) achieved 100% lossless greedy token identity across all 20 synthetic tests (including a 110-draft rollback stress test) and all 22 real-model runs, with `0` C and `0` C++ heap allocations.

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-arod/fig5_speculative_and_binary_budget.svg" alt="Speculative Decoding Wins and Losses (EXP-019) and Static Binary Size Pruning" loading="lazy" decoding="async" />
  </div>
  <figcaption>Speculative Decoding Wins and Losses (EXP-019) and Static Binary Size Pruning</figcaption>
</figure>

The benchmarks show which workloads speculation helps and which it hurts (96-token JSON-edit workload, `--temp 0`, median of 3 runs):
- Where it wins: on `LFM2-350M` (`65k` vocab, high prompt overlap), zero-weight Prompt Lookup (`K=8`) hit `2.14×` on CPU FP16 (`217.3 → 465.1 tok/s`), `1.46×` on Metal FP16 (`339.2 → 496.0 tok/s`), `1.50×` on CPU `Q4_TIED` (`483.9 → 726.9 tok/s`), and `1.41×` on Metal `Q4_TIED` (`650.5 → 919.4 tok/s`) with `+0.0–0.7 MiB` extra RSS.
- Where it loses: on `Qwen2.5-0.5B` (`151,936`-token vocabulary, `55%` acceptance), evaluating `M = K + 1` rows of the huge `lm_head` matmul during verification cost more than `55%` acceptance saved (`0.91×` CPU, `0.78×` Metal). Similarly, Mode 2 drafting a `350M` FP16 target with a same-size `350M` Q4 draft ran at `0.85×–0.91×` because the drafter was not small enough relative to the target. Mode 2 pays off only when a `0.35B–0.5B` drafter accelerates a `3B–35B` target.

---

<h2 id="nvme-moe">8. NVMe MoE offloading, canonical reduction, and a <code>&lt; 3 GiB</code> 35B-A3B budget (<code>M3</code>, <code>M7</code>, <code>M8</code>)</h2>

The most distinctive part of Arod is its memory-bounded NVMe MoE execution stack ([`core/moe_offload.cpp`](https://github.com/richardyliu/arod/blob/main/core/moe_offload.cpp), [`core/model_runner.cpp`](https://github.com/richardyliu/arod/blob/main/core/model_runner.cpp)). It went through three milestones (`M3`, `M7`, `M8`) and turned up two low-level bugs.

### Bug 1 (`EXP-009`, commit `62ee548`): out-of-order async FMA drift across W4A8 quantization boundaries
In `M3`, my double-buffered async `F_NOCACHE` `pread` loader overlapped cache-hit and shared-expert compute with background NVMe fetches, cutting I/O stall by `-69.0%` on `stress_moe_fp16` (`40 MiB` cap, actual RSS `36.95 MiB`) and `-84.9%` on `stress_moe_q4_tile` (`14 MiB` cap, actual RSS `12.03 MiB`), while co-activation repacking (`coact_dense_repacked`) cut dense sparse-FFN stall by `-70.2%` (`2.84×` decode).

Then the parity gate failed on `stress_moe_q4_tile`: asynchronous execution drifted from full-RAM execution by `max_abs = 4.625e-03` (`> 1e-4` limit), even though every expert weight loaded byte-for-byte identically.

The cause was floating-point non-associativity, amplified by dynamic activation quantization. Because cache-hit experts finished first and NVMe-fetched experts finished in completion order, `axpy_f32` accumulated `K` expert outputs in a different order than the canonical `k = 0..K-1` Top-K sequence. On ARM64, reversing `fmadd` order flipped 1 ULP in the residual stream; on the next layer, that 1 ULP straddled a rounding boundary in `Q4_TILE`'s dynamic INT8 activation quantization (`round(x / scale)`), amplifying a `1e-7` difference into `4.625e-03`.

The fix ([`core/model_runner.cpp`](https://github.com/richardyliu/arod/blob/main/core/model_runner.cpp#L3843-L3850)) preallocated a `[K, d]` slice `exp_out_buf` inside the static Arena (`+2 KB`), let async experts compute in any completion order into their own slot `k`, and accumulated `k = 0..K-1` in canonical order at the end. Drift dropped from `4.625e-03` to bit-exact `0.000e+00` across all 32 steps with zero throughput loss.

### Bug 2 (`EXP-020`): macOS battery power throttling `F_NOCACHE` `pread` workers
In `M7`, I added `end_graph_async` to overlap Metal GPU execution of hot/shared experts with CPU SIMD execution of NVMe-loaded cold experts (`-43.6%` stall, `1.13×–1.41×` E2E on `stress_moe_fp16`, `0.000e+00` repeat determinism). On battery power (`27%` charge), the CPU async MoE stall reductions shrank for no obvious reason. The cause was macOS's energy scheduler, which down-prioritized default-QoS background I/O worker threads issuing `F_NOCACHE` `pread` calls.

Adding one line at the entry of each I/O worker ([`core/moe_offload.cpp`](https://github.com/richardyliu/arod/blob/main/core/moe_offload.cpp#L570)):

```cpp
// core/moe_offload.cpp (line 570)
(void)::pthread_set_qos_class_self_np(QOS_CLASS_USER_INITIATED, 0);
```

restored `-68.0%` (`20.70 → 6.62 ms`, `1,908 tok/s`) and `-77.4%` (`4.60 → 1.04 ms`, `3,902 tok/s`) stall reductions even at `27%` battery.

### Scaling to 256 cold experts and `< 3 GiB` active RAM (`M8`, `EXP-022` to `EXP-024`)
The `M8` question was whether Arod could run a `Qwen3.5-35B-A3B` class architecture (`40` layers = `30` Gated DeltaNet + `10` Output-Gated GQA, `256` experts/layer, `top_k = 8`) in under `3 GiB` of active RAM without collapsing on NVMe I/O.

I validated the mechanics on a 256-expert stress fixture (`stress_moe_256e_q4.arod`, `332 MiB` on disk, `256` cold `Q4_TILE` experts/layer, `top_k = 8`) under a tight `48 MiB` RAM cap (measured isolated Peak RSS `45.34 MiB`, vs `225.42 MiB` Full-RAM):

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/building-arod/fig4_nvme_moe_and_35b_budget.svg" alt="256-Expert NVMe MoE Stall Scaling and Analytical Under-3-GiB Budget for Qwen3.5-35B-A3B" loading="lazy" decoding="async" />
  </div>
  <figcaption>256-Expert NVMe MoE Stall Scaling and Analytical Under-3-GiB Budget for Qwen3.5-35B-A3B</figcaption>
</figure>

1. High-concurrency QD=8 burst submission (`EXP-022`): Expanding the I/O pool to `io_workers = 8` (`kQueueCapacity = 256`), burst-submitting all missing `top_k = 8` cold experts under a single lock acquisition, and replacing linear cache scans with an `O(1)` free-slot list + bounded clock-hand victim scan cut cold NVMe stall by `-59.1%` at `w=4` (`115.03 → 47.07 ms`) and `-65.9%` at `w=8` (`39.18 ms`), while cutting warm stall `-91.2%` to `-100%` (`21.43 → 1.88 → 0.00 ms`, lifting decode `1,167.3 → 1,800.1 tok/s`, `70.4%` of Full-RAM at `4.5×` less RSS).
2. Zero-alloc CSR Expert-Grouped Prefill (`EXP-023`): Naively running token-by-token MoE during an `M`-token prompt reads up to `M × top_k` cold experts per layer (`2,592 MiB` at `M=256`). [`core/model_runner.cpp`](https://github.com/richardyliu/arod/blob/main/core/model_runner.cpp#L2890-L3225) runs an in-Arena counting sort / CSR grouping of `(token, k)` pairs by `expert_id` and streams each unique cold expert at most once per layer with batched `M_e`-row GEMM and canonical per-token accumulation:

| Prompt `M` (`stress_moe_256e_q4`, `48 MiB` cap) | Naive Flash Read | Grouped Flash Read | Flash Cut | Grouped Prefill | % of Full-RAM (`3,000 tok/s`) | Grouped OS RSS (vs Full-RAM) | Parity |
| :---: | ---: | ---: | :---: | ---: | :---: | :--- | :---: |
| `M=64` | `648.0 MiB` | `221.8 MiB` | `2.92×` | `2,159.8 tok/s` | `71.2%` | `50.12 MiB` (`4.92×` less) | `0.000e+00` |
| `M=128` | `1,296.0 MiB` | `253.4 MiB` | `5.11×` | `2,350.7 tok/s` | `78.7%` | `50.50 MiB` (`5.49×` less) | `0.000e+00` |
| `M=256` | `2,592.0 MiB` | `280.3 MiB` | `9.25×` | `2,595.3 tok/s` | `86.5%` | `50.78 MiB` (`5.98×` less) | `0.000e+00` |

3. Cross-layer Prerouter + Online Markov fallback (`EXP-024`): Evaluating a lightweight `HOT_RAM` linear/MLP `layers.{i}.prerouter` right after `ffn_norm` predicts layer `i+1`'s top experts and prefetches them non-evictingly while layer `i` computes. On `stress_moe_256e_q4`, the Learned Prerouter hit `78.7%–83.5%` accuracy, raising Expert Cache hit rate `6.5×` (`5.6% → 36.4%`), cutting total cold NVMe stall to `32.27 ms` (`-71.9%` vs `w=1`, `2.72×` faster cold wall time), and cutting Metal+CPU stall by `-32.9%` (`1.58 → 1.06 ms`), all at `0.000e+00` parity. For models without trained prerouter weights (`stress_moe_q4_tile` @ `14 MiB`), a `<= 256 KiB` zero-weight Online Markov transition table reaches `23.5%–27.8%` prefetch hits (`-13.6%..-20.4%` stall).
4. Analytical `< 3 GiB` budget for `Qwen3.5-35B-A3B` (`40L = 30 DeltaNet + 10 GQA`, `d=2048`, `256E/top-8`, `ctx=4096`): verified by `arod inspect --ram-budget` (which predicts `43.71 MiB` vs `45.34 MiB` actual isolated Peak RSS on `stress_moe_256e_q4 @ 48M`):
   - `HOT_RAM` (`Q4_TILE` `g=32`): tied Q4 embeddings (`272.8 MiB`) + 30 DeltaNet layers (`549.4 MiB`) + 10 Gated GQA layers (`146.3 MiB`) + 40 shared/router blocks (`107.7 MiB`) + 39 linear Prerouters (`39.0 MiB`) = `1,115.11 MiB` (`1,387.92 MiB` untied).
   - Runtime state: 10-layer Sparse KV Cache (`80.00 MiB` FP16 / `40.62 MiB` Q8) + 30-layer `O(1)` DeltaNet State (`62.81 MiB` FP32) + Arena (`32.00 MiB`) = `1.260 GiB` total non-expert base (`1.526 GiB` untied).
   - Bounded Cold Expert Cache (`16.88 GiB` Q4 / `9.38 GiB` Q2 experts on NVMe): leaves room for `1,056` cached Q4 expert slots (`1,782.0 MiB`, `1.69 MiB`/slot) or `1,900` cached Q2 slots (`1,781.2 MiB`, `0.94 MiB`/slot) while keeping total active RSS strictly `<= 3.000 GiB`.

---

<h2 id="cli-and-size">9. Rust control plane, compile-time pruning, and binary size discipline</h2>

An inference library is hard to evaluate until it can inspect models, run prompts, serve HTTP/SSE, and output reproducible benchmarks from a single binary. [`cli/`](https://github.com/richardyliu/arod/tree/main/cli) wraps `libarod.a` through a safe RAII FFI layer ([`cli/src/ffi.rs`](https://github.com/richardyliu/arod/blob/main/cli/src/ffi.rs)) and no `unsafe` reaches the command handlers:

- `arod inspect <model.arod> [--json] [--ram-budget 3G]`: parses the 256-byte header and 160-byte tensor directory without loading weights, reporting architecture, hybrid layer map, tied-Q4 embeddings, `HOT_RAM` vs `COLD_FLASH` byte totals, and an exact active-RSS + expert-slot projection.
- `arod run`: streams tokens with `--prefill` / `--decode` backend selection (supporting hybrid `metal -> cpu_simd`), `--spec {off|lookup|draft}`, `--io-workers 1..8`, `--prerouter {off|auto}`, and `--no-lora`.
- `arod serve`: OpenAI-compatible HTTP/1.1 + SSE streaming gateway (`/health`, `/v1/models`, `/v1/chat/completions`, `/metrics`).
- `arod bench`: automated warmup + multi-run median harness with JSON and Markdown output, plus automatic 4K default `--max-seq-len` caps.

`make check-size` enforces CI size caps on every release build, so the binaries stayed small as features accumulated from `M0` to `M8` (see Figure 5B):
- Full `M8` `build/libarod.a` (all 4 backends, LFM2, DeltaNet, Q2_LUT, Speculative, NVMe MoE v2): `687,528 B` (`671.41 KiB / 750 KiB` cap).
- Full `M8` `cli/target/release/arod`: `2,158,384 B` (`2.06 MiB / 2.50 MiB` cap).
- Compile-time feature pruning: `ENABLE_SPEC=0` drops speculative code cleanly (returning `AROD_ERR_UNSUPPORTED`), `ENABLE_HTP_SIM=0` strips the Hexagon simulator, and `ENABLE_METAL=0` cuts `libarod.a` to `328.7 KiB` for headless CPU-only ARM64 Linux or embedded targets.
