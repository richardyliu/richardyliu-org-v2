---
title: "Attributing 18 Frontier LLMs from Plain Text: A Technical Retrospective on Stylometry, Multi-Family LoRA, and Token-Level Likelihoods"
author: "Richard Liu"
date: "2026-12-10"
summary: "How I built a system that identifies which of 18 frontier LLMs (from 6 labs) wrote a single markdown-stripped paragraph of 40 to 270 words. Local CV of 0.800 fell to 0.482 on blind evaluation because of a distribution trap, and four GPU, PEFT, and FUSE bugs broke 2×T4 inference; I rebuilt the stack on source-fidelity data curation, orthogonal backbones trained on 2×H200, and closed-form Fast-DetectGPT likelihoods, and it still falls short of the 0.82+ frontier."
repo: "https://github.com/richardyliu/Name-That-LLM"
sections:
  - id: "attribution-paradox"
    label: "Attribution Paradox"
  - id: "architecture"
    label: "Architecture"
  - id: "blind-eval-collapse"
    label: "v1–v3 Collapse"
  - id: "t4-systems-bugs"
    label: "2×T4 Systems Bugs"
  - id: "v4-single-passage"
    label: "v4 Single-Passage"
  - id: "data-curation"
    label: "Data Curation"
  - id: "h200-scaling"
    label: "2×H200 Scaling"
  - id: "token-likelihoods"
    label: "Token Likelihoods"
  - id: "critique"
    label: "Remaining Gaps"
  - id: "reproduce"
    label: "Reproduce"
---

<h2 id="attribution-paradox">1. Why dense multi-model benchmarks overstate real-world attribution accuracy</h2>

Take a single 150-word paragraph of plain English with the markdown, headings, bullet lists, and original prompt removed. Can you tell whether `claude-opus-4-8` or `claude-opus-5` wrote it? `gpt-5.6-sol` or `gpt-5.6-terra`? `gemini-3.7-flash` or `gemini-3.8-flash`?

On paper, attributing text across 18 frontier models from 6 labs (`anthropic`, `google`, `moonshot`, `openai`, `qwen`, `zai`) under balanced accuracy is a clean multi-class NLP task. In practice, the geometry of the benchmark misled me for three versions:

1. The labeled reference set is a dense 18-per-prompt grid (`150 prompts × 18 models = 2,699 passages`). Every model answers almost every prompt. If you apply in-batch prompt centering (`h_i - mean_prompt(h)`), leave-one-out cluster centering, or per-prompt Sinkhorn/Hungarian matching (`18` distinct models per prompt), you remove topic variance and turn 18-way authorship attribution into a ranking problem inside each prompt. Under prompt-grouped 5-fold cross-validation the numbers look excellent: single-model OOF rises from `0.55 → 0.67`, and a 3-model ensemble with transductive cluster post-processing reaches `0.7295–0.800` CV.
2. Real-world blind text almost never arrives in 18-per-prompt bundles. In the blind evaluation set, most prompts appear only `1–2` times, and class frequencies are uneven and non-stationary. When a prompt-centered model wrapped in embedding clustering meets sparse `1–2`-per-prompt text, cosine clustering merges unrelated topics into artificial groups, centering subtracts the wrong topic mean, and per-cluster Sinkhorn pushes correct predictions into wrong classes. My `v3` stack, at `0.7295–0.800` CV, scored `0.482` on blind evaluation.

Running multi-backbone attribution under a strict offline budget of `2× NVIDIA Tesla T4` (`sm_75`, 15 GiB VRAM each, no native BF16 Tensor Cores) also turned up a series of low-level systems bugs: PyTorch's silent Turing BF16 software emulation (`15×` slowdown), GCS-FUSE `mmap` deadlocks under `transformers 5.x`, `PeftModel` accelerate-hook VRAM leaks, and a one-character bash escape bug that degraded an 8B embedding backbone without raising any error.

This writeup covers five iterations (`v1` → `v5` + `Phase 2`), the failures I hit and how I diagnosed them, and the rebuild around pure single-passage orthogonal backbones, domain-fidelity data curation, and token-level generative likelihoods.

### TL;DR

- The trap: early versions (`v1–v3`) scored `0.73–0.80` on dense local CV by exploiting same-prompt comparison, then fell to `0.482` on sparse blind evaluation. Meanwhile, hidden Tesla T4 BF16 emulation made multi-model inference time out after 9 hours.
- The rebuild: I removed every form of test-time clustering and fixed four T4/PEFT/FUSE systems bugs, which cut 3-model 5-fold runtime from `>14h` to `4h 15m`. I built a leak-free 77-source domain-fidelity auditor that filtered out `23,252` noisy community rows (`8.9%`), and trained four orthogonal backbone families (`Qwen3-14B`, `Qwen3-Embedding-8B`, `Gemma-2-9B`, `GLM-4-9B`) with an 8-depth concatenated LayerNorm head on `2× H200 NVL (140 GB)`. On top of those I added PB115 (`GLM-5.3` + `GLM-5.3-Flash`) token-level likelihoods and a 4-family closed-form Fast-DetectGPT curvature extractor.
- Measured progress: unbiased single-model 5-fold OOF went from `0.567` (`v3` raw) to `0.618` (`v4`, `0.578` blind eval), then to `0.6487` (`Qwen3-Embedding-8B v5`), `0.6457` (`Gemma-2-9B v5`), `0.6413` (`Qwen3-14B v5`), and `0.6142` (`GLM-4-9B v5`). Combining all four families reaches `0.6717` pure single-passage OOF (`LogLoss 0.8602`). Adding 4-family Ref-NLL curvature and 40%-coverage PB115 likelihoods brings strict nested-CV OOF to `0.72202` (`LogLoss 0.7625`, `Lab Accuracy 0.8877`, `Within-Lab Accuracy 0.8134`), with a `1–2/prompt` skewed mean of `0.7111`.

| Milestone | Measured result | Evidence / module |
| :--- | :--- | :--- |
| Controlled proof of the clustering trap | Reference `0.730` stack vs. adding prompt-group soft rebalance: `0.730 → 0.714` (`-0.016`); clustered `v3`: `0.7295` CV → `0.482` blind eval | Controlled blind A/B test; realistic `1–2/prompt` simulator ([`eval_single_passage.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/eval_single_passage.py)) |
| Tesla T4 inference hardening (`>14h → 4h 15m`) | Capability-gated native FP16 (`cap[0] >= 8`) + `merge_adapter()` + `disable_mmap` + zero-VRAM hooks: `7.3×` batch speedup (`19.8s → 2.72s/batch` on 14B), `0.01 GiB` post-model VRAM, `0.00e+00` hook parity | Verified on offline `2×T4` runtime and local parity tests ([`kaggle_submit_v4_single.ipynb`](https://github.com/richardyliu/Name-That-LLM/blob/main/notebooks/kaggle_submit_v4_single.ipynb)) |
| First pure single-passage result (`v4`) | Single 8B model (`qwen3_emb_8b_v4_s2`, zero clustering, `50 min` on `2×T4`): `0.578` blind eval, `+0.096` above 3-model clustered `v3` (`0.482`) | Colab A100 5-fold (`0.63422` max-ep / `~0.618` unbiased OOF) ([`qwen3_emb_8b_v4_s2_logits.npy`](https://github.com/richardyliu/Name-That-LLM/blob/main/outputs/oof/qwen3_emb_8b_v4_s2_logits.npy)) |
| 77-source domain-fidelity data curation (`v5`) | Train-only TF-IDF + 190-feat stylometry auditor scored `260,087` clean rows (`66` sources, `560` slices), dropped `23,252` noisy rows (`8.9%`) (worst slice `0.224`), built `157,221` HQ rows (`4,059–10,000`/class) | [`prepare_v5_hq.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/prepare_v5_hq.py), [`open_pool_v20_source_fidelity.csv`](https://github.com/richardyliu/Name-That-LLM/blob/main/data/processed/open_pool_v20_source_fidelity.csv), `data/processed/ext_v5_hq.parquet` (rebuilt via [`prepare_v5_hq.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/prepare_v5_hq.py)) |
| Orthogonal `v5` models on `2×H200 NVL` | Unbiased (`--save-last-epoch`) 5-fold OOF: `qwen3_emb_8b_v5_s2` = `0.64867`, `gemma2_9b_v5_s2` = `0.64571`, `qwen3_14b_v5_s2` = `0.64127`, `glm4_9b_v5_s2` = `0.61423`; 4-family pure blend = `0.67165` (`LogLoss 0.8602`) | `2×H200 NVL (140 GB)` at `$7.343/hr`, `98–100%` GPU-Util, `--no-grad-ckpt`, Gemma-2 `eager` parity ([`launch_2xh200.sh`](https://github.com/richardyliu/Name-That-LLM/blob/main/scripts/launch_2xh200.sh)) |
| Full Level-2 stack (+ 4-Ref-NLL + PB115) | Strict nested 5-fold OOF: `0.72202` (`LogLoss 0.7625`, `+0.0504` from PB115 at `40%` cover); `1–2/prompt` skewed mean: `0.71113`; `Lab Acc 0.8877` · `Within-Lab 0.8134` | [`pb115_engine.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/pb115_engine.py), [`train_meta_stacker.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/train_meta_stacker.py), [`meta_stacker_v2.joblib`](https://github.com/richardyliu/Name-That-LLM/blob/main/outputs/meta/meta_stacker_v2.joblib) |
| 4-family Ref-NLL + Fast-DetectGPT curvature | Exact closed-form `24`-feature generative tables extracted for all `2,699` reference passages across `Qwen3-14B`, `Gemma-2-9B`, `GLM-4-9B`, `Llama-3.1-8B` in 275 seconds total on 1×H200 (`55–86s`/model) | [`extract_ref_nll.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/extract_ref_nll.py) → `ref_{qwen14b,gemma2,glm4,llama31}_train.parquet` |

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/name-that-llm/fig1_evolution_staircase.svg" alt="System Evolution: From Clustered CV Collapse to Orthogonal Multi-Family + Likelihood Stack" loading="eager" decoding="async" />
  </div>
  <figcaption>System Evolution: From Clustered CV Collapse to Orthogonal Multi-Family + Likelihood Stack</figcaption>
</figure>

---

<h2 id="architecture">2. Architecture overview: three orthogonal attribution pillars</h2>

The system reads three kinds of signal from a short plain-text passage:

1. Pillar 1, multi-depth discriminative representation (`src/train_single_v4.py`). Shallow transformer blocks (`8–25%` depth) pick up punctuation habits, function-word cadence, and tokenizer artifacts; middle blocks (`35–67%`) pick up syntactic rhythm and clause transitions; deep blocks (`83–100%`) pick up discourse framing and hedging priors. Concatenating `8` independently LayerNorm'd depths across orthogonal model families (`Qwen3`, `Gemma-2 256k`, `GLM-4`, `Llama-3.1`) lets a single linear head weight every feature at every depth directly.
2. Pillar 2, token-level generative likelihood and analytical curvature (`src/pb115_engine.py` + `src/extract_ref_nll.py`). A discriminative LoRA asks *"does this passage look like model <em>m</em>?"* A generative likelihood engine asks *"how probable is every next token under model <em>m</em>, and how tightly does the chosen token hug <em>m</em>'s distribution peak?"* Combining exact `GLM-5.3` / `GLM-5.3-Flash` token-aligned features (`PB115`) with closed-form Fast-DetectGPT curvature from four open-weight reference causal LMs adds signal that supervised fine-tuning on `2,699` passages cannot learn by itself.
3. Pillar 3, lossless stylometry and prior-preserving calibration (`src/features.py` + `src/train_meta_stacker.py`). `190` case- and punctuation-preserving stylometric features, combined with nested-CV temperature calibration and a mild global prior-preserving Sinkhorn (`blend_w=0.25, target_mix=0.35`). There is no test-time prompt clustering anywhere.

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/name-that-llm/fig0_architecture_overview.svg" alt="End-to-End Attribution Architecture: Three Orthogonal Pillars, Nested-CV Meta-Stacker, and Offline 2×T4 Native FP16 Pipeline" loading="lazy" decoding="async" />
  </div>
  <figcaption>End-to-End Attribution Architecture: Three Orthogonal Pillars, Nested-CV Meta-Stacker, and Offline 2×T4 Native FP16 Pipeline</figcaption>
</figure>

### System module map

| Module / script | Responsibility |
| :--- | :--- |
| [`src/validation.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/validation.py) | Frozen 5-fold prompt-grouped splits (`folds.parquet`), `label_map.csv`, per-lab / per-length / confusion diagnostics |
| [`src/features.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/features.py) | `190` lossless stylometry features (whitespace, Unicode quotes/dashes, contractions, lexical bursts, sentence cadence) |
| [`src/baseline_stylo.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/baseline_stylo.py) | Track 1 lossless char/word TF-IDF + stylometry LR/SVC/LGBM baseline (`0.4008` pure single-passage OOF) |
| [`src/prepare_v5_hq.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/prepare_v5_hq.py) | Leak-free train-only 77-source domain-fidelity auditor → `ext_v5_hq.parquet` (`157,221` balanced rows) |
| [`src/train_single_v4.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/train_single_v4.py) | Pure single-passage `MultiDepthConcatLoRAClassifier` (Stage 1 + unbiased Stage 2, `--keep-layers`, `meta.json`) |
| [`src/pb115_engine.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/pb115_engine.py) | PB115 `115`-feature 18-class + 3-class `[Other/GLM-5.3/Flash]` OOF engine & coverage-gated hybrid calibration |
| [`src/extract_ref_nll.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/extract_ref_nll.py) | Single-pass multi-family causal-LM token NLL, entropy, top-k hit rate & exact closed-form Fast-DetectGPT curvature |
| [`src/eval_single_passage.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/eval_single_passage.py) | Zero-clustering single-passage evaluator + 20 realistic `1–2/prompt` Dirichlet-skewed test-layout simulations |
| [`src/train_meta_stacker.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/train_meta_stacker.py) | Strict 5-fold nested-CV Level-2 stacker (readers + Ref-NLL + PB115 + sibling residual + mild global Sinkhorn) |
| [`src/train_llm_lora.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/train_llm_lora.py) / [`clustering.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/clustering.py) / [`set_transformer.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/set_transformer.py) | Archived `v1–v3` prompt-centered / clustered pipeline, kept for forensic comparison and raw-head ablations |
| [`scripts/launch_2xh200.sh`](https://github.com/richardyliu/Name-That-LLM/blob/main/scripts/launch_2xh200.sh) / [`launch_4xh100.sh`](https://github.com/richardyliu/Name-That-LLM/blob/main/scripts/launch_4xh100.sh) / [`launch_phase2_2xh200.sh`](https://github.com/richardyliu/Name-That-LLM/blob/main/scripts/launch_phase2_2xh200.sh) | Reproducible multi-GPU cloud training launchers (`HF_HOME` safe, `--no-grad-ckpt`, Gemma-2 `eager` parity) |
| [`notebooks/kaggle_submit_v4_single.ipynb`](https://github.com/richardyliu/Name-That-LLM/blob/main/notebooks/kaggle_submit_v4_single.ipynb) | Offline `2×T4` production inference notebook (native FP16, `merge_adapter()`, zero-VRAM hooks, GCS-FUSE safe) |

### Eight engineering invariants

After the `v3` blind-eval collapse showed how easily dense local CV can mislead, I fixed 8 invariants for every later experiment:

1. Strict prompt-grouped 5-fold splits. All 18 passages from a given `prompt_id` are in the same fold (`folds.parquet`), with no prompt overlap between train and validation at any layer (Stage 1, Stage 2, PB115, Ref-NLL, or Meta-Stacker).
2. No test-time prompt clustering. No BGE clustering, no in-batch or leave-one-out prompt centering, no per-cluster Hungarian/Sinkhorn, and no cluster-based pseudo-labeling anywhere in training or inference.
3. No Stage-2 epoch-selection bias. Stage 2 saves a fixed final epoch (`--save-last-epoch`) instead of taking `max(val_bacc)` over 4 epochs, which had inflated `v4` OOF by `+0.015` on `540`-row validation folds.
4. Sparse skewed-layout validation. A post-processing step has to improve both the full 5-fold single-passage OOF and the mean of 20 realistic `1–2 passages/prompt` Dirichlet-skewed simulations (`eval_single_passage.py`).
5. Self-describing checkpoints (`meta.json`). Every saved fold writes `{model, keep_layers, tap_layers, pool_mode, instruct_prefix, append_eos, max_len}` alongside `lora/` + `head.pt`. Inference reads `meta.json` verbatim, so train and test preprocessing cannot drift apart.
6. Hardware-exact precision and attention parity. BF16 is gated on `torch.cuda.get_device_capability(0)[0] >= 8`, which forces native `float16` Tensor Cores on Turing `sm_75`, and `Gemma-2` always runs with `--attn-impl eager` so that `attn_logit_softcapping=50.0` matches bit for bit between H200 training and T4 inference.
7. Source-level external curation only. External data is scored at the `(source_dataset, model)` slice level with a train-only classifier. Individual rows are never filtered by predicted confidence, because that would throw away hard examples from clean sources.
8. Stress-tested `2×T4` memory and runtime envelopes. Every inference build runs a real `(batch_size, max_len)` forward stress test, asserts `torch.isfinite`, estimates full 5-fold wall-clock time, and checks that post-model VRAM falls back to `< 0.05 GiB`.

---

<h2 id="blind-eval-collapse">3. The <code>0.800 CV → 0.482</code> blind-eval collapse (<code>v1–v3</code> autopsy)</h2>

The first three iterations (`v1` lossless TF-IDF/stylometry, `v2` frozen multi-layer LLM probes + Set Transformer, `v3` 3-family prompt-centered LoRA) produced what looked like a textbook upward curve on local prompt-grouped 5-fold CV:

| Iteration | Architecture / method | Dense prompt-clustered CV | Pure single-passage OOF | Blind sparse evaluation |
| :--- | :--- | :---: | :---: | :---: |
| `v1` Track 1 | Lossless char/word TF-IDF + 190-feat stylometry | — | `0.40079` | — |
| `v2` Probes | Frozen multi-layer `Qwen3-4B / Gemma2-2B / GLM4-9B / Llama3.2-3B` | `0.59015` (Set L2) | `0.33336` (raw) | — |
| `v3` LoRA (`s2`) | `Qwen3-14B` (`--in-batch-center`) | `0.67093` | `0.54975` (raw head) | — |
| `v3` LoRA (`s2`) | `Gemma-2-9B` (`--in-batch-center`) | `0.66648` | `0.54123` (raw head) | — |
| `v3` LoRA (`s2`) | `GLM-4-9B-0414` (`--in-batch-center`) | `0.64867` | `0.52382` (raw head) | — |
| `v3` Ensemble | 3-family convex + 2-round transductive cluster Sinkhorn | `0.72945` (`~0.800` oracle clusters) | `0.5675` (raw heads) | `0.482` |
| Control A/B | Reference `0.730` stack vs. + prompt-group soft rebalance | — | — | `0.730 → 0.714` (`-0.016`) |

When the `v3` ensemble scored `0.482` on blind evaluation, a `-0.318` drop from clustered CV, my first guess was a corrupted adapter upload or a broken inference hook. A key-by-key audit ruled that out (`480` LoRA tensors + `37` head tensors intact, `0.00e+00` forward parity). The cause was a geometric mismatch:

1. Gradient starvation on the raw single-passage head. `v3`'s `--in-batch-center` loss sent ~75% of gradient updates into `centered_cls_head`, which depended on subtracting an exact 18-model prompt mean. That left the standalone `raw_logits` heads of the three 9B to 14B models stuck at `0.524–0.550` (`0.5675` blended).
2. Cluster poisoning on sparse text (`0.5675 → 0.482`). Blind passages arrive at only `~1–2` per prompt, so BGE cosine clustering merged unrelated prompts into synthetic clusters, subtracted invalid centroids, and let per-cluster Sinkhorn plus 2-round transductive pseudo-labeling amplify the errors by `-0.085`.
3. Controlled proof. Adding even a mild prompt-group soft rebalance (`lam=0.5, thr=0.90`) to a strong `0.730` reference baseline lowered blind accuracy from `0.730 → 0.714` (`-0.016`). After that experiment I dropped the prompt-clustering branch for good.

---

<h2 id="t4-systems-bugs">4. Four low-level systems bugs in offline <code>2×T4</code> inference</h2>

Getting 5-fold ensembles of 8B to 14B causal LMs to run reliably on an offline `2× Tesla T4` (`15 GiB × 2`, `9h` wall-clock cap) exposed four systems failures that never show up on a laptop or on A100/H200:

### Bug 1: PyTorch's silent 15× BF16 software emulation on Tesla T4
In PyTorch 2.x, `torch.cuda.is_bf16_supported()` defaults to `including_emulation=True` and returns `True` on Turing Tesla T4 (`sm_75`), even though Turing has no hardware BF16 Tensor Cores. `Qwen3-14B` in emulated `bfloat16` ran at `19.8s/batch`, which pushed a 3-model 5-fold run past `14 hours` and caused two 9-hour timeouts in a row.

Fix: gate precision on CUDA compute capability (`sm_80+` = Ampere/Hopper), which forces native `torch.float16` Tensor Cores on T4, and call `peft_base.merge_adapter()` / `unmerge_adapter()` around each fold (`0.00e+00` numerical diff, `+25–30%` free speedup):

```python
# notebooks/kaggle_submit_v4_single.ipynb
has_native_bf16 = torch.cuda.is_available() and torch.cuda.get_device_capability(0)[0] >= 8
dtype = torch.bfloat16 if has_native_bf16 else torch.float16
```

`Qwen3-14B` batch latency fell by `7.3×` (`19.8s → 2.72s/batch`), and full 3-model 5-fold wall time went from `>14h` to `4h 15m`.

### Bug 2: the 40-minute GCS-FUSE `mmap` deadlock
Base weights mounted over GCS-FUSE (`/kaggle/input/datasets/...`, e.g., `glm-4-9b-0414`) deadlocked indefinitely (`40+` minutes at `0%` GPU) under the multi-threaded async `safetensors` `mmap()` loader in `transformers 5.x`.

Fix: set `os.environ['HF_DEACTIVATE_ASYNC_LOAD'] = '1'` and pass `disable_mmap=('datasets' in str(base_path))` into `AutoModel.from_pretrained()`. Model loading went from an indefinite hang to `196 seconds`.

### Bug 3: `PeftModel` CPU re-dispatch and a `12.64 GiB` cross-model VRAM leak
With `max_memory={0: '13.2GiB', 1: '13.2GiB'}`, `Qwen3-14B` spilled 1 or 2 layers to CPU. `PeftModel.from_pretrained` then stripped the accelerate hooks and re-dispatched `embed_tokens` onto CPU after `in_dev` had already been cached. Between models, leftover local references (`decoder_layers`, `live_base`, `emb_mod`) leaked `12.64 GiB` and caused an OOM on Model 2. Calling `remove_hook_from_module(peft_base, recurse=True)` to clean up crashed with `AttributeError: 'PeftModel' object has no attribute '_hf_hook'`, because `PeftModel.__getattr__` delegates `hasattr` to `base` while `delattr` fails on `PeftModel`.

Fix: dispatch with `device_map='balanced'` and `{0: '13.7GiB', 1: '13.9GiB'}` (no CPU offload), resolve `in_dev` *after* wrapping with `PeftModel`, send intermediate layers straight to CPU through zero-VRAM forward hooks (`output_hidden_states=False`), and tear down only via `remove_hook_from_module(base, recurse=True)` + explicit `del` + `gc.collect()` + `torch.cuda.ipc_collect()`. Post-model VRAM now drops to `0.01 GiB` per T4.

### Bug 4: the literal `\\n` bash escape bug in `Qwen3-Embedding-8B`
In `v4`, passing `--instruct-prefix "Instruct: ...\nQuery: "` through a shell command wrote a literal two-character `\\n` into `meta.json` instead of a real newline `\n`. That broke the instruction boundary `Qwen3-Embedding-8B` was pretrained on, and nothing raised an error. Decoding it with `args.instruct_prefix = args.instruct_prefix.replace("\\n", "\n")` in [`src/train_single_v4.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/train_single_v4.py#L254) (checked by an offline unit test) fed directly into `Qwen3-Embedding-8B`'s `+0.031` unbiased OOF jump (`~0.618 → 0.64867`) in `v5`.

---

<h2 id="v4-single-passage">5. Pure single-passage architecture (<code>v4</code>): multi-depth concatenation and the first result</h2>

With the clustering trap removed and the `2×T4` runtime fixed, I rebuilt the discriminative backbone from scratch in [`src/train_single_v4.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/train_single_v4.py):

1. 8-depth concatenated LayerNorm head (`MultiDepthConcatLoRAClassifier`). Instead of collapsing shallow and deep transformer layers into one scalar weighted sum, the head taps `8` fractional depths (`[0.08, 0.17, 0.25, 0.35, 0.50, 0.67, 0.83, 1.00]`), pools each layer in FP32, applies a separate `nn.LayerNorm(H)` per depth, concatenates them into `(B, H × 8)` (`28,672–40,960` dims), and classifies with `5×` multi-sample dropout (`0.10..0.30`) plus a `0.10`-weighted auxiliary 6-lab loss.
2. Backbone-matched pooling:
   - `mean_no_bos` for base causal LMs (`Qwen3-14B-Base`, `Gemma-2-9B`, `GLM-4-9B-0414`, `Llama-3.1-8B`), masking token `0` (the causal-LM attention sink) before averaging.
   - `last_token` + `--append-eos` + real-`\n` `--instruct-prefix` with L2 normalization on the final depth for `Qwen3-Embedding-8B`.
3. Layer truncation (`--keep-layers`). Truncating `Qwen3-14B-Base` from `40 → 28` layers removes `30%` of training compute and `7.5 GiB` of inference VRAM without hurting attribution quality, because stylistic fingerprints concentrate in the early through upper-middle blocks.
4. First pure single-passage result (`v4`). One 8B model (`qwen3_emb_8b_v4_s2`), trained on Colab A100 over `100k` external passages, scored `0.63422` OOF (`~0.618` unbiased) and `0.578` on blind evaluation in `50 minutes`. That is `+0.096` over the whole 3-model clustered `v3` ensemble (`0.482`).

Breaking down the remaining `-0.040` gap between unbiased OOF and blind evaluation pointed to three upgrades for `v5`:
1. Fix the literal `\\n` prompt escape bug.
2. Remove the `+0.015` Stage-2 selection bias from taking the best of 4 epochs, using `--save-last-epoch`.
3. Audit and gate all `77` heterogeneous community sources in the external training pool.

---

<h2 id="data-curation">6. Data curation (<code>v5</code>): auditing 77 sources for domain fidelity (<code>ext_v5_hq.parquet</code>)</h2>

Community-collected LLM corpora (`348,023` passages across `77` sources in Open Pool v20) mix high-fidelity API captures with noisy slices generated under mismatched system prompts, disabled reasoning flags (`kimi-k3` `gen_reasoning=off`), different temperatures, or heavy post-processing. Training on all of it without filtering hurts blind generalization.

In [`src/prepare_v5_hq.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/prepare_v5_hq.py), I built a leak-free domain-fidelity auditor that sees only training data:

1. Fit a lossless char `(2,5)` + word `(1,2)` TF-IDF + `190`-feature stylometry `LogisticRegression` only on the `2,699` reference passages (5-fold prompt-grouped OOF BAcc = `0.3249`), recording each model's baseline recall <em>R</em><sub>ref</sub>[<em>m</em>] and mean true-class probability <em>p̄</em><sub>ref</sub>[<em>m</em>].
2. Apply hard hygiene filters (no near-reference prompt overlap `max_cos_train < 0.60`, `36–275` words, no `\n` or `**` markdown, drop `kimi-k3` `gen_reasoning=off`, deduplicate `(prompt_canon, model)` and exact text). This leaves `260,087` clean passages across `66` sources (`560` `(source, model)` slices).
3. Compute empirical-Bayes shrunk slice fidelity against the train-only oracle:
   <div class="equation"><math display="block" xmlns="http://www.w3.org/1998/Math/MathML"><mtext>fidelity</mtext><mo>(</mo><mi>s</mi><mo>,</mo><mi>m</mi><mo>)</mo><mo>=</mo><mn>0.5</mn><mo>·</mo><mfrac><mrow><mtext>recog_rate</mtext><mo>(</mo><mi>s</mi><mo>,</mo><mi>m</mi><mo>)</mo></mrow><mrow><msub><mi>R</mi><mtext>ref</mtext></msub><mo>[</mo><mi>m</mi><mo>]</mo></mrow></mfrac><mo>+</mo><mn>0.5</mn><mo>·</mo><mfrac><mrow><msub><mover><mi>p</mi><mo>¯</mo></mover><mtext>claimed</mtext></msub><mo>(</mo><mi>s</mi><mo>,</mo><mi>m</mi><mo>)</mo></mrow><mrow><msub><mover><mi>p</mi><mo>¯</mo></mover><mtext>ref</mtext></msub><mo>[</mo><mi>m</mi><mo>]</mo></mrow></mfrac></math></div>
4. Gate at the `(source, model)` slice level (`floor = 0.58`, relaxed to `0.46` for the rarer classes `qwen3.8-max`, `gemini-3.7-flash`, `kimi-k3`). Individual rows are never dropped by per-row confidence, so hard passages from clean sources stay in.

The audit showed large quality differences between sources ([`open_pool_v20_source_fidelity.csv`](https://github.com/richardyliu/Name-That-LLM/blob/main/data/processed/open_pool_v20_source_fidelity.csv)):

| Slice tier | Example external sources | Rows | Weighted fidelity | Min slice fidelity | Action |
| :--- | :--- | ---: | ---: | ---: | :--- |
| Bottom (noisy) | `kilupy/ntl-18-model-corpus` | `3,359` | `0.598` | `0.224` | Dropped noisy slices |
| Bottom (noisy) | `prvsiyan/prvsiyans-extended...` | `4,583` | `0.715` | `0.302` | Dropped noisy slices |
| Bottom (noisy) | `trnhip/ntl-proxy-gen` | `1,359` | `0.721` | `0.362` | Dropped noisy slices |
| Bottom (noisy) | `kilupy/ntl-claude-family...` | `14,148` | `0.597` | `0.465` | Dropped noisy slices |
| Top (golden) | `kaanefekeles/ntl-claude-ap...` | `18,649` | `0.901` | `0.756` | Kept + upweighted |
| Top (golden) | `elliotthankinson/ntl-exact...` | `7,537` | `0.904` | `0.442` | Clean slices kept |
| Top (golden) | `kiffaz210/ntl-glm53-nebius...` | `3,512` | `0.895` | `0.839` | Kept + upweighted |
| Top (golden) | `drjcfmd/ntl-generated-v2` | `20,072` | `0.866` | `0.491` | Clean slices kept |

The audit pruned `23,252` low-fidelity rows (`8.9%`) and produced `data/processed/ext_v5_hq.parquet`: `157,221` fidelity-weighted rows (`79.1 MB`), balanced across all 18 classes (`4,059` on the rarest, `qwen3.8-max`, and `5,474–10,000` across the other 17).

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/name-that-llm/fig2_source_fidelity_audit.svg" alt="77-Source Open Pool v20 Domain-Fidelity Audit" loading="lazy" decoding="async" />
  </div>
  <figcaption>77-Source Open Pool v20 Domain-Fidelity Audit</figcaption>
</figure>

---

<h2 id="h200-scaling">7. Scaling <code>v5</code> on <code>2× NVIDIA H200 NVL (140 GB)</code>: orthogonal families and compute cost</h2>

Most community attribution stacks lean heavily on Qwen checkpoints (5 Qwen variants + 1 Llama-3.1, no Google Gemma-2, no Zhipu GLM-4). To get more diverse representations, Wave 1 paired four distinct tokenizer and pretraining families, all deployable in native FP16 on `2×T4`.

### Choosing and running cloud GPUs
- Marketplace pricing and hardware. Turning off Vast.ai's `Secure Cloud Only` toggle while keeping `Verified Only` + `Reliability ≥ 99.15%` + `On-Demand` dropped `2× H200 NVL (140 GB)` pricing from `$11.717/hr` → `$7.343/hr` (`-37.3%`, `4,954 Mbps` download, `344 GB` RAM, `7.6 GB/s` NVMe, `220 GB` disk).
- Why `140 GB` of VRAM mattered. Disabling gradient checkpointing (`--no-grad-ckpt`) gave a `~1.45×` wall-clock speedup, but `Gemma-2-9B (42L eager)` used `105.8 GiB` of VRAM, which would have OOM'd an 80 GiB H100 right away. On the `140 GB` H200 NVL, both GPUs stayed at `492–501 W / 500 W`, `98–100%` GPU-Util, and `70–80°C`, and pulled full 18 to 28 GB checkpoints in `21–65 seconds`.
- Two architecture traps I caught before spending GPU hours:
  1. Checking `transformers.models.gemma2.modeling_gemma2` before launch confirmed that `sdpa` warns on Gemma-2's `attn_logit_softcapping=50.0`, so I pinned `Gemma-2-9B` to `--attn-impl eager` for bit-exact parity with `2×T4` inference.
  2. Inspecting `Qwen3.5-9B`'s `config.json` before Phase 2 showed that it wraps its text layers inside a multimodal `Qwen3_5ForConditionalGeneration` (`text_config` / `language_model`). Keeping Phase 2 on verified text-only `AutoModel` backbones (`Qwen3-32B`, `Gemma-2-27B`, `Qwen2.5-14B`) avoided an H200 crash in hour 2.
- Disk hygiene. Pinning `export HF_HOME="$(pwd)/.hf_cache"` kept `~105 GB` of HuggingFace weights inside the `220 GB` workspace instead of overflowing the root container disk. At the end of the session, an aborted background download of `Qwen3-32B` (`~65 GB`) triggered `[Errno 28] No space left on device` while I was staging the 20 LoRA folds into `/tmp`. Clearing `.hf_cache` freed `136 GB` and left every trained checkpoint in `outputs/` untouched.

### Two-stage `v5` training recipe and calibration table

Every `v5` backbone used the same two-stage recipe in [`src/train_single_v4.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/train_single_v4.py):
- Stage 1 (shared external pre-finetuning): `157,221` rows from `ext_v5_hq.parquet` × `2` full epochs (`314,442` row-passes, `9,826` optimizer steps at effective batch size `32`), inverse-class-frequency × `source_fidelity × match_weight` sample weighting, differential learning rates (`head_lr = 3 × lora_lr`), TF32 + BF16, and `eval_every = 1/3 epoch` zero-shot tracking on reference Fold 0.
- Stage 2 (5-fold unbiased reference calibration): loaded from `stage1_best/lora` + `head.pt` + `meta.json` (inheriting `keep_layers`, `tap_layers`, `pool_mode`, `instruct_prefix`, `append_eos`, `max_len` automatically), then fine-tuned for a fixed `2` epochs on each prompt-grouped fold with `--save-last-epoch`, so no validation epoch gets cherry-picked.

| Model family | Config & H200 telemetry | Stage-1 zero-shot Fold0 (Ep 1 → Ep 2) | Stage-2 unbiased 5-fold OOF | Calibrated temp `T` & LogLoss | Pure 4-model `v5` weight |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `qwen3_emb_8b_v5_s2` (`Qwen3-Embedding-8B`) | `36L`, `last_token`, fixed `\n`, `max_len=448`, `r=24`, `32.2 rows/s`, `78.1 GiB` | `0.4763 → 0.63595` | `0.64867` | `T=0.938` · `LL 0.9473` | `0.3680` |
| `gemma2_9b_v5_s2` (`Gemma-2-9B`) | `42L`, `eager` softcapping, `256k` vocab, `max_len=384`, `r=24`, `24.1 rows/s`, `105.8 GiB` | `0.5360 → 0.61762` (`0.6246` 5f zero-shot) | `0.64571` | `T=0.967` · `LL 0.9602` | `0.2935` |
| `qwen3_14b_v5_s2` (`Qwen3-14B-Base`) | `keep=28/40L`, `mean_no_bos`, `max_len=384`, `r=32`, `29.9 rows/s`, `77.9 GiB` | `0.5712 → 0.62861` (`0.6265` 5f zero-shot) | `0.64127` | `T=0.944` · `LL 0.9719` | `0.2426` |
| `glm4_9b_v5_s2` (`GLM-4-9B-0414`) | `40L`, `mean_no_bos`, `max_len=384`, `r=24`, `28.9 rows/s`, `80.8 GiB` | `0.58008` (peak at Ep 1, the highest Ep 1 score) | `0.61423` | `T=0.873` · `LL 1.0477` | `0.0960` |
| 4-family `v5` pure blend | Native FP16 `2×T4` runtime `~3.8h` total (zero clustering) | — | `0.67165` | `LL 0.8602` (`-0.087` vs. best solo) | `1.0000` |

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/name-that-llm/fig3_v5_training_and_weights.svg" alt="H200 Stage-1 Learning Curves and Level-1 Nested-CV Orthogonal Ensemble Weights" loading="lazy" decoding="async" />
  </div>
  <figcaption>H200 Stage-1 Learning Curves and Level-1 Nested-CV Orthogonal Ensemble Weights</figcaption>
</figure>

### Four decisions made during the `v5` run
1. Not cutting Stage 1 to 1 epoch. At minute 15, measured `rows/s` (`29.9` on 14B, `24.1` on Gemma-2) showed that `157k × 2 epochs` would take ~`3.1–3.8h` per model; my original estimate had assumed `100k` rows. I let Epoch 2 finish, and it paid off: cosine LR decay alone lifted zero-shot Fold 0 by `+0.0574` on `Qwen3-14B` (`0.5712 → 0.6286`) and by `+0.0816` on `Gemma-2-9B` (`0.5360 → 0.6176`).
2. Lowering the Stage-2 learning rate mid-run (`2.0e-5 → 1.5e-5`). `gemma2_9b_v5_s2` peaked at Ep 01 (`0.64815 / 0.65000`, loss `1.27`) and dipped `-0.006` at Ep 02 (`loss 0.82`), a sign of mild Epoch-2 overfitting on `2,160` reference rows. With Stage-2 LR lowered to `1.5e-5`, `glm4_9b_v5_s2` improved from `Ep1 → Ep2` on all 5 folds (`0.621→0.638`, `0.598→0.609`, `0.624→0.633`, `0.596→0.604`, `0.580→0.587`) with no overfitting.
3. Using idle GPU time. GPU 0 (`qwen3_14b + qwen3_emb_8b`) finished `~3.5 hours` before GPU 1, so the minute `qwen3_emb_8b_v5_s2` exited (`0.64867`) I shipped a `20 KB` patch to GPU 0 and extracted all four 24-feature Ref-NLL tables in `275 seconds` at no extra rental cost.
4. Checkpointing before spending more. When the cloud instance paused at `6.6h` (`~$50` spent), all three finished 5-fold models, all four Ref-NLL tables, and `glm4_9b_v5/stage1_best` (`0.58008`) were safe on disk. Instead of spending another `$24+` on `Qwen3-32B` before validating the 4-family stack on blind text, I spent `10 minutes` (`~$1.30`) running `GLM-4-9B` Stage 2, verified the upload, and destroyed the instance.

---

<h2 id="token-likelihoods">8. Phase 2: generative token likelihoods (<code>PB115</code> + 4-family Fast-DetectGPT curvature)</h2>

Discriminative 8B to 14B classifiers alone plateau around `0.69–0.73` blind accuracy, because supervised fine-tuning on `2,699` labeled passages cannot recover the exact next-token probability geometry of the open-weight target models. Phase 2 adds two orthogonal generative likelihood stages:

### Pillar 2A: PB115 (`GLM-5.3` + `GLM-5.3-Flash`, [`src/pb115_engine.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/pb115_engine.py))
From the `115` token-aligned generative features (`54` summary/diff + `61` paired head-32/tail-32/high-entropy/Fast-DetectGPT/rank-diff features computed from quantized `GLM-5.3` and `GLM-5.3-Flash` weights), I fit two prompt-grouped 5-fold classifiers (`LogisticRegression + LightGBM` blend):
- An 18-class generative likelihood head (`ll_18`, standalone OOF = `0.24378`)
- A 3-class `[Other, glm-5.3, glm-5.3-flash]` marginal log-odds head (`ll_m3`, 5-fold OOF BAcc = `0.81082`, ROC-AUC `glm-5.3 = 0.95210`, `glm-5.3-flash = 0.93071`)

To keep `2×T4` runtime down, PB115 runs only on the top `40%` of passages ranked by reader `P(glm-5.3) + P(glm-5.3-flash)` (`max_cover=0.40`, ~35 to 40 min on `2×T4`). I evaluated it with nested 5-fold CV on top of the full 4-family `v5` + 4-family Ref-NLL + Track 1 stack ([`src/train_meta_stacker.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/train_meta_stacker.py)):

| Pipeline stage (no test clustering, strict nested 5-fold CV) | Full 5-fold OOF BAcc | LogLoss | 20× realistic `1–2/Prompt` skewed mean | Std |
| :--- | :---: | :---: | :---: | :---: |
| 1. 4-family readers + 4-family Ref-NLL + Track 1 | `0.67165` | `0.8495` | `0.65747` | `0.03374` |
| 2. + PB115 hybrid (`40%` coverage) | `0.72128` (`+0.04963`) | `0.7637` | `0.71113` (`+0.05366`) | `0.03079` |
| 2b. + PB115 hybrid (`100%` coverage upper bound) | `0.72238` | `0.7682` | `0.70771` | `0.02935` |
| 3. + PB115 (`40%`) + mild global Sinkhorn (`0.25 / 0.35`) | `0.72128` | `0.7630` | `0.70830` | `0.02910` |
| 4. + PB115 + mass-preserving stylo sibling residual + mild Sinkhorn | `0.72202` | `0.7625` | `0.70992` | `0.03010` |

At `40%` coverage, PB115 matches `100%` coverage on full OOF (`0.7213` vs `0.7224`), beats it on the realistic `1–2/prompt` skewed evaluations (`0.7111` vs `0.7077`) and on LogLoss (`0.7637` vs `0.7682`), and needs `60%` less test-time compute.

### Pillar 2B: multi-family reference causal-LM NLL and closed-form Fast-DetectGPT curvature ([`src/extract_ref_nll.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/extract_ref_nll.py))
PB115 only measures likelihood under the Zhipu GLM family. To extend generative curvature to all 6 labs, [`src/extract_ref_nll.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/extract_ref_nll.py) extracts 24 exact generative statistics per open-weight causal LM in a single forward pass. It computes Fast-DetectGPT curvature analytically from the full-vocabulary softmax, with no perturbation sampling:

```python
# src/extract_ref_nll.py — exact closed-form analytical Fast-DetectGPT curvature in 1 forward pass
logp = F.log_softmax(sl, dim=-1)                # (L-1, V)
p = logp.exp()
tok_lp = logp.gather(1, tg.unsqueeze(1)).squeeze(1)
mu = (p * logp).sum(dim=-1)                     # E_p[log p] = -H(p)
var = (p * logp * logp).sum(dim=-1) - mu * mu   # Var_p[log p]
sig = torch.sqrt(var.clamp(min=1e-6))
fdg = (tok_lp.sum() - mu.sum()) / math.sqrt(float(np.square(sig).sum()) + 1e-6)
```

On 1×H200 NVL, scoring all `2,699` reference passages with 4 orthogonal open-weight causal LMs took 275 seconds in total:
- `ref_qwen14b_train.parquet` (`Qwen/Qwen3-14B-Base`): `86.3 s` (`(2699, 25)`)
- `ref_gemma2_train.parquet` (`unsloth/gemma-2-9b`, `eager`): `65.1 s` (`(2699, 25)`)
- `ref_glm4_train.parquet` (`zai-org/GLM-4-9B-0414`): `68.9 s` (`(2699, 25)`)
- `ref_llama31_train.parquet` (`unsloth/Meta-Llama-3.1-8B`): `55.1 s` (`(2699, 25)`)

Together with cross-family deltas (`xdelta:{p1}-{p2}:{lp_mean, lp_q50, bpc, fdg, ent_mean, top1}`), [`src/train_meta_stacker.py`](https://github.com/richardyliu/Name-That-LLM/blob/main/src/train_meta_stacker.py) builds a `132`-feature generative table (`0.21152` standalone 18-class OOF) and feeds it into strict nested 5-fold L-BFGS-B convex optimization alongside the readers and the lossless stylometry:

| Level-1 component | Solo 5-fold OOF | Nested-CV weight | Why it gets weight |
| :--- | :---: | :---: | :--- |
| `gemma2_9b_v5_s2` | `0.64571` | `0.2374` | Highest ensemble weight. Google's 256k tokenizer and pretraining produce errors orthogonal to Qwen's |
| `qwen3_emb_8b_v5_s2` | `0.64867` | `0.2281` | Strongest solo model (`last_token` + fixed `\n` + `max_len=448`) |
| `qwen3_14b_v5_s2` | `0.64127` | `0.1931` | High-capacity `28L` `r=32` `mean_no_bos` anchor |
| `qwen3_emb_8b_v4_s2` | `0.63422` | `0.1286` | Different `100k` data subset and checkpoint |
| `track1_tfidf_stylo` | `0.40079` | `0.1023` | Exact surface punctuation and character n-grams, orthogonal to dense BPE embeddings |
| `ref_nll_multifamily` (132 feats) | `0.21152` | `0.0854` | Pure generative log-prob and analytical Fast-DetectGPT curvature across 4 open-weight labs |
| `glm4_9b_v5_s2` | `0.61423` | `0.0252` | Independent Zhipu tokenizer and pretraining (Stage-1 Ep 1 peak) |

On top of this calibrated Level-1 distribution, nested-CV PB115 calibration (`w18 = 0.5089, w3 = 0.1826` at `40%` cover), the stylometry sibling residual, and a mild global Sinkhorn bring the full system to `0.72202` OOF (`LogLoss 0.7625`).

---

<h2 id="critique">9. What remains between <code>~0.74</code> and the <code>0.82+</code> frontier</h2>

Error analysis on the full `0.72202` `v5` + Ref-NLL + PB115 stack (`Lab Accuracy = 0.8877`, `Within-Lab Accuracy = 0.8134`, `<60w = 0.5535` vs. `120–200w = 0.8166` / `>200w = 0.8351`) shows that lab-level attribution is close to solved (~89%). Most of the gap between `~0.72–0.75` and `0.82+` comes from telling sibling models within a lab apart:

<figure class="research-figure">
  <div class="research-figure__frame">
    <img src="/research/name-that-llm/fig4_per_model_recall_and_length.svg" alt="Per-Model Recall Across 18 Frontier LLMs and Accuracy by Passage Length" loading="lazy" decoding="async" />
  </div>
  <figcaption>Per-Model Recall Across 18 Frontier LLMs and Accuracy by Passage Length</figcaption>
</figure>

### 1. Four sibling confusion clusters cause most remaining errors
| Confused pair | Bidirectional errors (full `0.7220` stack OOF) | Root cause and planned fix |
| :--- | :---: | :--- |
| `gemini-3.7-flash` ↔ `gemini-3.8-flash` | `91` (`49 + 42`) | Adjacent Google checkpoints; `Gemma-2-27B` + deeper Google Ref-NLL + clean matched Gemini pairs |
| `gpt-5.6-sol` ↔ `gpt-5.6-terra / luna` | `60+` (`25 + 18 + 17`) | Tight OpenAI 5.6 sibling cluster (`gpt-5.6-terra` has only `5,474` HQ rows); targeted clean data + `32B` + `max_len=768` |
| `claude-fable-5` ↔ `glm-5.3 / flash` | `58` (`22 + 20 + 16`) | `claude-fable-5` is still the hardest class (`0.4631` recall, up from `0.4027`); needs targeted contrastive pairs |
| `gpt-5.5` ↔ `kimi-k3` | `35` (`19 + 16`) | Cross-lab stylistic overlap on concise prose (`kimi-k3` has `5,734` HQ rows) |

### 2. Public corpora set a data ceiling
Stacking more LoRA backbones trained on the same `ext_v5_hq.parquet` gives diminishing returns around `0.76–0.79`. Getting past `0.81+` is mostly a data-quality problem. Generating `10k–20k` very clean, single-paragraph, markdown-free passages for the 6 to 8 hardest sibling classes (`gemini-3.7/3.8-flash`, `gpt-5.6-sol/terra/luna`, `claude-fable-5`, `qwen3.8-max`, `kimi-k3`) gets far more accuracy per dollar than adding a seventh 8B backbone.

### 3. Context truncation (`384` vs `768`), larger backbones (`27B/32B`), and self-distillation
Wave 1 trained three of the four backbones at `max_len=384` for throughput, which clips the closing sentences of longer passages, where attribution accuracy exceeds `85%`. The next iteration ([`scripts/launch_phase2_2xh200.sh`](https://github.com/richardyliu/Name-That-LLM/blob/main/scripts/launch_phase2_2xh200.sh)) is already set up to fit inside the same `2×T4` native-FP16 memory envelope:
- `Qwen3-32B` (`keep=22/64L`, `~23.3 GB` FP16 on `2×T4`, `max_len=512`)
- `Gemma-2-27B` (`keep=18/46L`, `eager`, `~22.3 GB` FP16 on `2×T4`)
- `Qwen3-14B-Base` long-context (`keep=28`, `max_len=768`), plus soft-label self-distillation from the full ensemble into a compact, highest-ROI runtime lineup (`< 8.5h` total on `2×T4`).

---

<h2 id="reproduce">10. Appendix: reproducibility and environment</h2>

### Hardware and measurement setup
- Local workstation (data audit, stylometry, PB115, meta-stacking, unit tests): Apple Silicon Mac, Python 3.12 (`.venv`).
- Cloud training (`v5` and 4-family Ref-NLL): verified on-demand `2× NVIDIA H200 NVL (143,771 MiB VRAM each)`, AMD EPYC 7663 (`74.7` vCPU, `344 GB` RAM), `220 GB` NVMe (`$7.343/hr`).
- Offline inference target: `2× NVIDIA Tesla T4 (15 GiB VRAM each, sm_75)`, `9-hour` wall-clock cap.

### Reproduction commands
```bash
git clone https://github.com/richardyliu/Name-That-LLM.git && cd Name-That-LLM

# 1. Audit all 77 external sources (train-only scorer) & build ext_v5_hq.parquet (157,221 rows)
uv run python -m src.prepare_v5_hq

# 2. Pack self-contained 66 MB training bundle & run 2xH200-NVL training (on cloud box)
bash scripts/pack_h100_bundle_v5.sh
# On 2xH200 box: nohup bash scripts/launch_2xh200.sh > logs/master.log 2>&1 &

# 3. Run PB115 5-fold OOF engine + Level-2 Nested-CV Meta-Stacker locally
uv run python -m src.pb115_engine
uv run python -m src.train_meta_stacker

# 4. Regenerate all 4 publication figures (docs/figures/fig1..fig4.png)
uv run python docs/generate_charts.py

# 5. Pack Phase 2 lightweight patch (4-Family Ref-NLL + Qwen3-32B + Gemma-2-27B + Long-Context 768)
bash scripts/pack_phase2_patch.sh
```
