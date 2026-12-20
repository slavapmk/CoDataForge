# Training format smoke acceptance

Base: `ecce9bc8eb7e25ea44b26602bee467fccaabdaf7`, branch `task/training-format-smoke`. Every fixture is synthetic and local.

## Coverage

`backend/scripts/training-smoke/smoke_export_matrix.py` calls the production `backend/app/exporters.py` and exports every supported format/type pair: 32 total. Counts: JSON 4, JSONL 4, Axolotl 4, TRL 4, LLaMA-Factory 3, MS-SWIFT 4, Unsloth 4, OpenAI fine-tuning 2, Alpaca 2, ShareGPT 1. The matrix skips exporter-declared unsupported combinations: LLaMA-Factory RL, OpenAI KTO/RL, Alpaca KTO/RL, ShareGPT DPO/KTO/RL.

The fixture contains system/user/assistant/tool turns, tool-call ID and schema, reasoning, DPO chosen/rejected, KTO completion and label, RL answer, and per-message weights. The script opens generated files/archives, parses rows, checks expected fields, and checks loss metadata. It creates files only under `backend/scripts/training-smoke/generated/`.

## Library checks

With `trl==1.5.1` and `datasets==5.2.0`, `smoke_trl_loader.py` used the real `datasets.load_dataset("json", ...)` implementation on all four emitted TRL dataset files. It also imports the SFT, DPO, KTO and GRPO trainer/config APIs.

`smoke_trl_preprocess.py` then instantiated local TRL 1.5.1 SFT, DPO and KTO trainers with an in-memory randomly initialized tiny GPT-2 and a locally created WordLevel tokenizer. No hub IDs or pretrained assets are used, and `use_cpu=True`. SFT went through TRL's dataset formatting and official collator with the generated script settings `packing=False` and `max_length=256`. DPO and KTO went through trainer dataset tokenization/preprocessing. Assertions checked the resulting token ID fields and labels. KTO uses two synthetic copies with opposite labels, as its preprocessing requires both classes. No training step was run.

**Confirmed mask gap:** for a source message with `weight: 0`, TRL's official non-packed collator labelled its body tokens (only the first sequence token was ignored in this tiny fixture). TRL does not map DataForge per-message weights to loss masks. Both browser-local and server-produced TRL exports now warn only when at least one message has `weight: 0`; `weight: 1` alone does not trigger the warning. They use code `TRL_LOSS_MASKS_NOT_APPLIED` and EN/RU text that says the weight is retained as metadata but the generated starter does not apply it as a loss mask. The TRL row and canonical JSONL retain both zero and one weights. Other formats' warning rules are unchanged. Unit assertions cover zero, one and canonical preservation.

An earlier TRL 1.5.1 preprocessing check with `packing=True`, `max_length=256` completed, but emitted runtime warnings that default attention may cross-contaminate packed samples and only listed flash-attention variants are known to reliably support packing. No flash-attn or forward/backward pass was used, so runtime isolation was not verified. Both generated TRL SFT starters now set `packing=False`; re-enabling packing requires verifying a supported attention implementation first.

## Evidence levels and limits

- **Actual library load and preprocessing:** Hugging Face Datasets read local JSONL. TRL 1.5.1 performed SFT formatting/collation and DPO/KTO preprocessing on local synthetic objects.
- **Structural checks:** all 32 supported pairs were exported by application code and parsed; TRL output fields and generated script trainer references were checked.
- **Not verified:** no optimizer step, GPU, model download or training. Axolotl, LLaMA-Factory, MS-SWIFT and Unsloth were not installed or invoked. OpenAI fine-tuning was not submitted to an API; no external service received data. Their exported files were only checked locally for structure and declared losses.

## Reproduce on Windows PowerShell

From the worktree root with Python 3.13:

```powershell
Push-Location backend\scripts\training-smoke
py -3.13 -m venv .venv-smoke
.\.venv-smoke\Scripts\python -m pip install -r requirements-smoke.lock
.\.venv-smoke\Scripts\python smoke_export_matrix.py
.\.venv-smoke\Scripts\python smoke_trl_loader.py
.\.venv-smoke\Scripts\python smoke_trl_preprocess.py
Pop-Location
```

The lock file pins the exercised versions, including TRL 1.5.1, Datasets 5.2.0, Transformers 5.27.1, Accelerate 1.16.0 and Torch 2.16.0. Package installation is isolated in this directory's venv. No Docker is needed.

Unit regressions: from the worktree root, run `Push-Location backend\tests; $env:PYTHONPATH=(Resolve-Path '..').Path; python -m unittest test_export_formats.py; Pop-Location` (14 tests) and `Push-Location frontend; npm test -- --run src/engine/exporters/exporters.test.ts; Pop-Location` (87 tests). The frontend has no package lock, so its local test dependencies were installed with `npm install --ignore-scripts --no-audit --no-fund --package-lock=false`; no package manifest was changed.

## Official references

- [TRL SFTTrainer](https://huggingface.co/docs/trl/sft_trainer)
- [TRL DPOTrainer](https://huggingface.co/docs/trl/dpo_trainer)
- [TRL KTOTrainer](https://huggingface.co/docs/trl/kto_trainer)
- [Hugging Face Datasets JSON loading](https://huggingface.co/docs/datasets/loading)

These are official docs. The smoke exercised the pinned versions listed above; online docs may describe later versions.
