"""Server-side dataset renderers for the DataForge framework matrix."""

from __future__ import annotations

import json
import re
import shlex
import tempfile
import zipfile
from typing import Any


FORMATS = {"json", "jsonl", "axolotl", "trl", "llama-factory", "ms-swift", "unsloth", "openai-ft", "alpaca", "sharegpt"}
TYPES = {"sft", "dpo", "kto", "rl"}
UNSUPPORTED = {
    "llama-factory": {"rl"},
    "openai-ft": {"kto", "rl"},
    "alpaca": {"kto", "rl"},
    "sharegpt": {"dpo", "kto", "rl"},
}
LLAMA_FACTORY_TEMPLATES = {"chatml": "qwen", "kimi-chatml": "kimi_vl", "llama3": "llama3", "llama4": "llama4", "gemma": "gemma", "mistral-tekken": "mistral", "deepseek": "deepseek3", "harmony": "gpt", "glm": "glm4", "granite": "granite3", "phi4": "phi4", "phi4-mini": "phi"}

WARNING_RU = {
    "ALPACA_DPO_REJECTED_DROPPED": "В Alpaca нет полей для пар предпочтений. Отклонённый вариант пропускается, выбранный вариант становится ответом.",
    "KTO_LABEL_MISSING_SKIPPED": "Строка KTO без метки исключена из trainer-экспорта, поскольку trainer требует явную метку true/false.",
    "LOSS_MASKS_DROPPED": "Маски потерь обучения в этом формате не сохраняются.",
    "TRL_LOSS_MASKS_NOT_APPLIED": "Экспорт TRL сохраняет веса сообщений как метаданные, но стартовый скрипт не применяет weight: 0 как маску потерь.",
    "MODEL_TEMPLATE_REVIEW": "Перед обучением проверьте совместимость конфигурации, шаблона модели и установленной версии тренера.",
    "MULTITURN_COLLAPSED": "Структура диалога с несколькими ходами сворачивается в этом формате.",
    "REASONING_INLINE_OR_DROPPED": "Рассуждение включается в текст или пропускается этим форматом.",
    "REASONING_STYLE_DEFAULTED": "Стиль рассуждений модели не задан. По умолчанию используются разделители <think>.",
    "REJECTED_TEXT_FLATTENED": "Отклонённый текст преобразуется в обычную строку.",
    "RL_ANSWER_MISSING": "В записи RL отсутствует ожидаемый ответ. Добавьте answer, иначе экспортируемое поле solution/answer будет пустым.",
    "REWARD_FUNCTION_REQUIRED": "Для Axolotl GRPO перед обучением требуется настроить функцию оценки.",
    "ROLE_BOUNDARIES_FLATTENED": "Границы ролей сообщений в этом формате не сохраняются.",
    "TOOLS_FLATTENED": "Данные инструментов преобразуются в текст или пропускаются этим форматом.",
    "TOOL_CALL_IDS_DROPPED": "ID вызовов инструментов не сохраняются, поэтому результаты могут потерять связь с вызовами.",
    "UNSLOTH_SPLITS_IGNORED": "Пример скрипта Unsloth обучается только на train и не оценивает validation или test.",
}


def validate(format_name: str, dataset_type: str) -> None:
    if format_name not in FORMATS or dataset_type not in TYPES or dataset_type in UNSUPPORTED.get(format_name, set()):
        raise ValueError("FORMAT_UNSUPPORTED")


def _messages(data: dict[str, Any], key: str = "messages") -> list[dict[str, Any]]:
    value = data.get(key) or []
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _text(messages: list[dict[str, Any]], reasoning: bool, include_system: bool, strip_prior: bool = False, prompt_context: bool = False, think_delimiters: list[str] | None = None) -> str:
    result = []
    final_assistant = max((i for i, message in enumerate(messages) if message.get("role") == "assistant"), default=-1)
    for index, message in enumerate(messages):
        role = message.get("role", "user")
        if not include_system and role in {"system", "developer"}:
            continue
        content = str(message.get("content", ""))
        trace = message.get("reasoning") or message.get("thinking")
        if reasoning and trace and not prompt_context and (not strip_prior or index == final_assistant):
            opening, closing = think_delimiters or ["<think>", "</think>"]
            content = f"{opening}\n{trace}\n{closing}" + (f"\n\n{content}" if content else "")
        calls = message.get("tool_calls") or message.get("toolCalls") or []
        if calls:
            content = (content + "\n" if content else "") + json.dumps(calls, ensure_ascii=False)
        if content:
            result.append(content)
    return "\n\n".join(result)


def _canonical(messages: list[dict[str, Any]], reasoning: bool, include_system: bool, strip_prior: bool = False, prompt_context: bool = False, reasoning_style: str = "inline", think_delimiters: list[str] | None = None) -> list[dict[str, Any]]:
    result = []
    final_assistant = max((i for i, message in enumerate(messages) if message.get("role") == "assistant"), default=-1)
    for index, source in enumerate(messages):
        role = source.get("role", "user")
        if not include_system and role in {"system", "developer"}:
            continue
        item = {"role": role, "content": str(source.get("content", ""))}
        trace = source.get("reasoning") or source.get("thinking")
        if reasoning and trace and not prompt_context and (not strip_prior or index == final_assistant):
            if reasoning_style == "harmony":
                item["thinking"] = trace
            else:
                opening, closing = think_delimiters or ["<think>", "</think>"]
                item["content"] = f"{opening}\n{trace}\n{closing}\n\n" + item["content"]
        calls = source.get("tool_calls") or source.get("toolCalls")
        if calls:
            item["tool_calls"] = [
                {"id": call.get("id", ""), "type": "function", "function": {
                    "name": call.get("name") or (call.get("function") or {}).get("name", ""),
                    "arguments": call.get("arguments") if isinstance(call.get("arguments"), str) else json.dumps(call.get("arguments", {}), ensure_ascii=False),
                }}
                for call in calls if isinstance(call, dict)
            ]
        call_id = source.get("tool_call_id") or source.get("toolCallId")
        if call_id:
            item["tool_call_id"] = call_id
        if source.get("name"):
            item["name"] = source["name"]
        if source.get("weight") is not None:
            item["weight"] = source["weight"]
        result.append(item)
    return result


def _tools(ex: dict[str, Any], as_string: bool = False):
    tools = ex.get("tools") or []
    if not tools:
        return None
    normalized = [{"type": "function", "function": tool.get("function", tool)} for tool in tools if isinstance(tool, dict)]
    if as_string:
        normalized = [item["function"] for item in normalized]
        return json.dumps(normalized, ensure_ascii=False)
    return normalized


def _has_masks(*arrays: list[dict[str, Any]]) -> bool:
    return any(message.get("weight") is not None for array in arrays for message in array)


def _has_zero_weights(*arrays: list[dict[str, Any]]) -> bool:
    return any(message.get("weight") == 0 for array in arrays for message in array)


def _has_tool_links(*arrays: list[dict[str, Any]]) -> bool:
    return any(message.get("toolCalls") or message.get("tool_calls") or message.get("toolCallId") or message.get("tool_call_id") for array in arrays for message in array)


def _llama_messages(messages: list[dict[str, Any]], reasoning: bool, include_system: bool, think_delimiters: list[str] | None = None) -> list[dict[str, str]]:
    role_names = {"developer": "system", "tool": "tool"}
    output = []
    for item in _canonical(messages, reasoning, include_system, think_delimiters=think_delimiters):
        calls = item.get("tool_calls") or []
        if calls:
            converted = []
            for call in calls:
                function = call.get("function") or {}
                try: arguments = json.loads(function.get("arguments", "{}"))
                except (TypeError, ValueError): arguments = function.get("arguments", "")
                converted.append({"name": function.get("name", ""), "arguments": arguments})
            output.append({"role": "function_call", "content": json.dumps(converted[0] if len(converted) == 1 else converted, ensure_ascii=False)})
        else:
            output.append({"role": role_names.get(item["role"], item["role"]), "content": item["content"]})
    return output


def _row(ex: dict[str, Any], fmt: str, typ: str, options: dict[str, Any]) -> tuple[dict[str, Any], list[tuple[str, str]]]:
    reasoning = options.get("include_reasoning", True)
    include_system = options.get("include_system", True)
    prompt = _messages(ex)
    chosen, rejected = _messages(ex, "chosen"), _messages(ex, "rejected")
    completion = _messages(ex, "completion")
    answer = ex.get("answer", "")
    label = ex.get("label")
    losses: list[tuple[str, str]] = []
    strip_prior = bool(options.get("strip_prior_thinking", False))
    prompt_context = typ in {"dpo", "kto", "rl"}
    reasoning_style = options.get("reasoning_style", "inline")
    think_delimiters = options.get("think_delimiters")
    force_inline = fmt in {"llama-factory", "ms-swift", "openai-ft", "alpaca", "sharegpt"} or (fmt == "axolotl" and typ != "sft")
    effective_style = "inline" if force_inline else reasoning_style
    def render(items, prompt=False, strip=True):
        return _canonical(items, reasoning, include_system, strip_prior if strip else False, prompt, effective_style, think_delimiters)
    msg = render(prompt, prompt_context)
    if fmt == "jsonl":
        result = {"type": "preference" if typ == "dpo" else typ, "messages": msg}
        if typ == "dpo":
            result.update(chosen=render(chosen), rejected=render(rejected))
        elif typ == "kto":
            result["completion"] = render(completion)
            if "label" in ex: result["label"] = label
        elif typ == "rl":
            result["answer"] = answer
        if ex.get("tools"):
            result["tools"] = _tools(ex)
        return result, losses
    if fmt in {"axolotl", "trl", "unsloth"}:
        if fmt == "axolotl" and typ != "sft":
            result = {"prompt": _text(prompt, reasoning, include_system, strip_prior, True, think_delimiters)}
            if typ == "dpo": result.update(chosen=_text(chosen, reasoning, include_system, strip_prior, False, think_delimiters), rejected=_text(rejected, reasoning, include_system, strip_prior, False, think_delimiters))
            elif typ == "kto":
                result.update(completion=_text(completion, reasoning, include_system, strip_prior, False, think_delimiters))
                if "label" in ex: result["label"] = label
            else: result["answer"] = answer
            losses.append(("ROLE_BOUNDARIES_FLATTENED", "Prompt and continuation roles are flattened to text."))
            if _has_tool_links(prompt, chosen, rejected, completion): losses.append(("TOOL_CALL_IDS_DROPPED", "Tool call IDs and tool result links are not represented by Axolotl user-defined columns."))
            if ex.get("tools"): losses.append(("TOOLS_FLATTENED", "Tool schemas are omitted by Axolotl user-defined columns."))
            if _has_masks(prompt, chosen, rejected, completion): losses.append(("LOSS_MASKS_DROPPED", "Training masks are not represented by Axolotl user-defined columns."))
        elif typ == "sft":
            result = {"messages": msg}
            if ex.get("tools"): result["tools"] = _tools(ex)
        elif typ == "dpo":
            result = {"prompt": msg, "chosen": render(chosen), "rejected": render(rejected)}
        elif typ == "kto":
            result = {"prompt": msg, "completion": render(completion)}
            if "label" in ex: result["label"] = label
        else:
            result = {"prompt": msg, "answer": answer}
        if fmt == "trl" and _has_zero_weights(prompt, chosen, rejected, completion):
            losses.append(("TRL_LOSS_MASKS_NOT_APPLIED", "TRL export retains message weights as metadata, but the generated starter script does not apply weight: 0 as a loss mask."))
        return result, losses
    if fmt == "llama-factory":
        if typ == "sft":
            if _has_masks(prompt): losses.append(("LOSS_MASKS_DROPPED", "Training masks are not represented by LLaMA-Factory rows."))
            if _has_tool_links(prompt): losses.append(("TOOL_CALL_IDS_DROPPED", "Structured tool-call/result IDs are not retained by LLaMA-Factory message conversion."))
        elif typ == "dpo":
            if _has_masks(prompt, chosen, rejected): losses.append(("LOSS_MASKS_DROPPED", "Per-message masks in DPO records are not represented by LLaMA-Factory output."))
            if _has_tool_links(prompt, chosen, rejected): losses.append(("TOOL_CALL_IDS_DROPPED", "Structured tool-call/result IDs in DPO records are not retained."))
        else:
            if _has_masks(prompt, completion): losses.append(("LOSS_MASKS_DROPPED", "Per-message masks in KTO records are not represented by LLaMA-Factory output."))
            if _has_tool_links(prompt, completion): losses.append(("TOOL_CALL_IDS_DROPPED", "Structured tool-call/result IDs in KTO records are not retained."))
        if typ == "sft": return {"messages": _llama_messages(prompt, reasoning, include_system, think_delimiters), **({"tools": _tools(ex, True)} if ex.get("tools") else {})}, losses
        if typ == "dpo": return {"messages": _llama_messages(prompt, reasoning, include_system, think_delimiters), "chosen": {"role": "assistant", "content": _text(chosen, reasoning, include_system, strip_prior, False, think_delimiters)}, "rejected": {"role": "assistant", "content": _text(rejected, reasoning, include_system, strip_prior, False, think_delimiters)}, **({"tools": _tools(ex, True)} if ex.get("tools") else {})}, losses + [("ROLE_BOUNDARIES_FLATTENED", "DPO continuations are flattened to assistant text.")]
        result = {"messages": _llama_messages(prompt, reasoning, include_system, think_delimiters) + _llama_messages(completion, reasoning, include_system, think_delimiters), **({"tools": _tools(ex, True)} if ex.get("tools") else {})}
        if "label" in ex: result["label"] = label
        return result, losses
    if fmt == "ms-swift":
        if typ == "dpo":
            result = {"messages": msg + render(chosen), "rejected_response": _text(rejected, reasoning, include_system, strip_prior, False, think_delimiters)}
            losses.append(("REJECTED_TEXT_FLATTENED", "Rejected continuation is flattened to text."))
        elif typ == "kto":
            result = {"messages": msg + render(completion)}
            if "label" in ex: result["label"] = label
        elif typ == "rl": result = {"messages": msg, "solution": answer}
        else: result = {"messages": msg}
        if typ == "dpo" and _has_tool_links(prompt, chosen, rejected):
            losses.append(("TOOL_CALL_IDS_DROPPED", "Structured tool-call/result links are not preserved in the chosen messages or rejected text."))
        if typ == "dpo" and _has_masks(chosen, rejected, prompt):
            losses.append(("LOSS_MASKS_DROPPED", "Training masks are not preserved for DPO messages or rejected text."))
        if ex.get("tools"): result["tools"] = _tools(ex, True)
        return result, losses
    if fmt == "openai-ft":
        if typ == "sft":
            output = [{k: v for k, v in message.items() if k != "weight"} if message.get("role") != "assistant" else message for message in msg]
            return {"messages": output, **({"tools": _tools(ex)} if ex.get("tools") else {})}, [("LOSS_MASKS_DROPPED", "Non-assistant message loss weights are removed by the target API.")] if any(m.get("weight") is not None for m in prompt if m.get("role") != "assistant") else losses
        dpo_losses = [("ROLE_BOUNDARIES_FLATTENED", "DPO continuations are reduced to one flattened assistant message.")]
        if _has_tool_links(prompt, chosen, rejected): dpo_losses.append(("TOOL_CALL_IDS_DROPPED", "Structured tool-call/result links in DPO continuations are not preserved."))
        if _has_masks(prompt, chosen, rejected): dpo_losses.append(("LOSS_MASKS_DROPPED", "Per-message training masks in DPO continuations are not preserved."))
        return {"input": {"messages": msg, **({"tools": _tools(ex)} if ex.get("tools") else {})}, "preferred_output": [{"role": "assistant", "content": _text(chosen, reasoning, include_system, strip_prior, False, think_delimiters)}], "non_preferred_output": [{"role": "assistant", "content": _text(rejected, reasoning, include_system, strip_prior, False, think_delimiters)}]}, dpo_losses
    legacy_messages = msg
    if fmt == "sharegpt":
        role_names = {"user": "human", "assistant": "gpt", "system": "system", "developer": "system", "tool": "observation"}
        row = {"conversations": [{"from": role_names.get(m["role"], "human"), "value": m["content"]} for m in legacy_messages]}
        if ex.get("tools"): losses.append(("TOOLS_FLATTENED", "Tool schemas are not representable in ShareGPT output."))
        if _has_tool_links(prompt): losses.append(("TOOL_CALL_IDS_DROPPED", "Structured tool-call/result links are not representable in ShareGPT output."))
        if any(m.get("weight") is not None for m in prompt): losses.append(("LOSS_MASKS_DROPPED", "Training masks are not represented by ShareGPT output."))
        return row, losses
    instruction = next((m["content"] for m in legacy_messages if m["role"] == "user"), "")
    completion_source = chosen if typ == "dpo" else completion if typ == "kto" else []
    assistant_source = completion_source if typ == "dpo" else legacy_messages
    assistant = next((m for m in assistant_source if m.get("role") == "assistant"), None)
    if assistant is None and typ != "dpo":
        assistant = next((m for m in completion_source if m.get("role") == "assistant"), None)
    output = _text([assistant], reasoning, include_system, strip_prior, False, think_delimiters) if assistant else ""
    system = next((m["content"] for m in legacy_messages if m["role"] in {"system", "developer"}), "")
    if len([m for m in legacy_messages if m["role"] == "user"]) > 1 or len([m for m in legacy_messages + completion_source if m["role"] == "assistant"]) > 1:
        detail = "Alpaca keeps the first user turn and first chosen assistant turn; other turns are omitted." if typ == "dpo" else "Alpaca output keeps the first user turn and first assistant turn only."
        losses.append(("MULTITURN_COLLAPSED", detail))
    if ex.get("tools"): losses.append(("TOOLS_FLATTENED", "Tool schemas are not represented by Alpaca output."))
    if _has_tool_links(prompt, completion_source): losses.append(("TOOL_CALL_IDS_DROPPED", "Structured tool-call/result links are not represented by Alpaca output."))
    if any(m.get("weight") is not None for m in prompt): losses.append(("LOSS_MASKS_DROPPED", "Training masks are not represented by Alpaca output."))
    if typ == "dpo": losses.append(("ALPACA_DPO_REJECTED_DROPPED", "Alpaca has no preference-pair columns; the rejected continuation is omitted and the chosen continuation becomes output."))
    return {"instruction": instruction, "input": system, "output": output}, losses


def _canonical_record(source: dict[str, Any], typ: str, options: dict[str, Any]) -> dict[str, Any]:
    """Apply reasoning/system options while preserving other canonical fields."""
    result = dict(source)
    reasoning = options.get("include_reasoning", True)
    include_system = options.get("include_system", True)
    strip_prior = bool(options.get("strip_prior_thinking", False))
    result["messages"] = _canonical(_messages(source), reasoning, include_system, strip_prior, typ in {"dpo", "kto", "rl"}, options.get("reasoning_style", "inline"), options.get("think_delimiters"))
    for key in ("chosen", "rejected", "completion"):
        if key in source:
            result[key] = _canonical(_messages(source, key), reasoning, include_system, strip_prior, False, options.get("reasoning_style", "inline"), options.get("think_delimiters"))
    if source.get("tools"):
        result["tools"] = _tools(source)
    if typ == "dpo":
        result["type"] = "preference"
    return result


def _trl_script(fmt: str, typ: str, options: dict[str, Any], validation: bool) -> str:
    model = options.get("target_model_hf_id") or options.get("target_model_id") or "REPLACE_WITH_BASE_MODEL"
    if fmt == "trl":
        trainers = {"sft": ("from trl import SFTConfig, SFTTrainer", "SFTTrainer", "SFTConfig"), "dpo": ("from trl import DPOConfig, DPOTrainer", "DPOTrainer", "DPOConfig"), "kto": ("from trl.experimental.kto import KTOConfig, KTOTrainer", "KTOTrainer", "KTOConfig"), "rl": ("from trl import GRPOConfig, GRPOTrainer", "GRPOTrainer", "GRPOConfig")}
        import_line, trainer, config = trainers[typ]
        arg = "max_length=MAX_LENGTH, packing=False" if typ == "sft" else "max_completion_length=MAX_LENGTH" if typ == "rl" else "max_length=MAX_LENGTH, beta=0.1"
        validation_arg = ', eval_dataset=dataset["validation"]' if validation else ""
        data_files_literal = '{"train": "data/train.jsonl"' + (', "validation": "data/validation.jsonl"' if validation else "") + "}"
        rl_func = 'def reward_exact_answer(completions, answer, **kwargs):\n    rewards = []\n    for completion, expected in zip(completions, answer):\n        text = completion[-1]["content"] if isinstance(completion, list) else str(completion)\n        rewards.append(1.0 if expected and expected in text else 0.0)\n    return rewards\n' if typ == "rl" else ""
        reward_arg = ", reward_funcs=[reward_exact_answer]" if typ == "rl" else ""
        return f'''"""Generated TRL 1.5 training entry point."""
from datasets import load_dataset
from peft import LoraConfig
{import_line}
MODEL_ID = {json.dumps(model)}
MAX_LENGTH = {int(options.get("max_length", 4096))}
dataset = load_dataset("json", data_files={data_files_literal})
{rl_func}peft_config = LoraConfig(r=32, lora_alpha=64, lora_dropout=0.05, target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"], task_type="CAUSAL_LM")
args = {config}(output_dir="./outputs", num_train_epochs=3, per_device_train_batch_size=2, gradient_accumulation_steps=4, learning_rate=2e-4, lr_scheduler_type="cosine", warmup_ratio=0.1, bf16=True, gradient_checkpointing=True, logging_steps=10, {arg})
trainer = {trainer}(model=MODEL_ID, args=args, train_dataset=dataset["train"]{validation_arg}, peft_config=peft_config{reward_arg})
trainer.train()
trainer.save_model("./outputs/final")
'''
    imports = {"sft": "from trl import SFTConfig, SFTTrainer", "dpo": "from trl import DPOConfig, DPOTrainer", "kto": "from trl.experimental.kto import KTOConfig, KTOTrainer", "rl": "from trl import GRPOConfig, GRPOTrainer"}[typ]
    trainer_name = {"sft": "SFTTrainer", "dpo": "DPOTrainer", "kto": "KTOTrainer", "rl": "GRPOTrainer"}[typ]
    config_name = {"sft": "SFTConfig", "dpo": "DPOConfig", "kto": "KTOConfig", "rl": "GRPOConfig"}[typ]
    extra_config = "dataset_text_field=\"text\", max_length=MAX_LENGTH, packing=True" if typ == "sft" else "max_completion_length=MAX_LENGTH" if typ == "rl" else "max_length=MAX_LENGTH, beta=0.1"
    training_options = "optim=\"adamw_8bit\", lr_scheduler_type=\"cosine\", warmup_ratio=0.1, logging_steps=10, "
    sft_map = 'dataset = dataset.map(lambda example: {"text": tokenizer.apply_chat_template(example["messages"], tokenize=False)})' if typ == "sft" else ""
    reward = 'def reward_exact_answer(completions, answer, **kwargs):\n    rewards = []\n    for completion, expected in zip(completions, answer):\n        text = completion[-1]["content"] if isinstance(completion, list) else str(completion)\n        rewards.append(1.0 if expected and expected in text else 0.0)\n    return rewards\n' if typ == "rl" else ""
    reward_arg = ", reward_funcs=[reward_exact_answer]" if typ == "rl" else ""
    return f'''"""Generated Unsloth training entry point."""
from unsloth import FastLanguageModel
from datasets import load_dataset
{imports}
MODEL_ID = {json.dumps(model)}
model, tokenizer = FastLanguageModel.from_pretrained(model_name=MODEL_ID, max_seq_length={int(options.get("max_length", 4096))}, load_in_4bit=True)
model = FastLanguageModel.get_peft_model(model, r=32, lora_alpha=64, lora_dropout=0.05, target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"], bias="none", use_gradient_checkpointing="unsloth")
dataset = load_dataset("json", data_files="data/train.jsonl", split="train")
{sft_map}
{reward}trainer = {trainer_name}(model=model, processing_class=tokenizer, train_dataset=dataset, args={config_name}({extra_config}{training_options}output_dir="./outputs", num_train_epochs=3, per_device_train_batch_size=2, gradient_accumulation_steps=4, learning_rate=2e-4){reward_arg})
trainer.train()
trainer.save_model("./outputs/final")
tokenizer.save_pretrained("./outputs/final")
'''


def write_bundle(rows, fmt: str, typ: str, options: dict[str, Any], project: dict[str, Any], artifact) -> tuple[str, list[dict[str, str]]]:
    """Stream rendered records through disk spools and write the ZIP to disk."""
    validate(fmt, typ)
    if fmt in {"json", "jsonl"} and not options.get("split_files"):
        defaulted = False
        with open(artifact, "wb") as output:
            if fmt == "json": output.write(b"[")
            first = True
            typ = options.get("dataset_type", "sft")
            for original in rows:
                if "reasoning_style" not in options and any(message.get("reasoning") or message.get("thinking") for message in _messages(original)):
                    defaulted = True
                rendered = _canonical_record(original, typ, options)
                if fmt == "json":
                    if not first: output.write(b",")
                    output.write(json.dumps(rendered, ensure_ascii=False, separators=(",", ":")).encode())
                else:
                    output.write(json.dumps(rendered, ensure_ascii=False, separators=(",", ":")).encode() + b"\n")
                first = False
            if fmt == "json": output.write(b"]")
        detail = "No model reasoning style was supplied; inline <think> delimiters are used by default."
        return fmt, ([{"code": "REASONING_STYLE_DEFAULTED", "detail": detail, "detail_en": detail, "detail_ru": WARNING_RU["REASONING_STYLE_DEFAULTED"]}] if defaulted else [])

    warnings: dict[str, str] = {}
    warning_rows: dict[str, list[str]] = {}
    model_id = options.get("target_model_hf_id") or options.get("target_model_id") or "REPLACE_WITH_BASE_MODEL"
    yaml_model_id = json.dumps(model_id, ensure_ascii=False)
    counts = {"train": 0, "validation": 0, "test": 0}
    has_tools = False
    split_enabled = bool(options.get("split_files"))
    spools = {name: tempfile.TemporaryFile(mode="w+b") for name in counts}
    try:
        for row_index, original in enumerate(rows):
            if typ == "kto" and fmt not in {"json", "jsonl"} and "label" not in original:
                warning_rows.setdefault("KTO_LABEL_MISSING_SKIPPED", []).append(str(original["id"]) if original.get("id") else f"row:{row_index + 1}")
                warnings["KTO_LABEL_MISSING_SKIPPED"] = f"KTO row {row_index + 1} has no explicit label and was skipped; trainer formats require label=true or label=false."
                continue
            rendered, losses = _row(original, fmt, typ, options) if fmt not in {"json", "jsonl"} else (_canonical_record(original, typ, options), [])
            if typ == "rl" and not original.get("answer"):
                losses.append(("RL_ANSWER_MISSING", "RL record has no expected answer; the exported solution/answer field is empty. Add answer before training."))
            has_tools = has_tools or bool(rendered.get("tools"))
            has_reasoning = any(message.get("reasoning") or message.get("thinking") for key in ("messages", "chosen", "rejected", "completion") for message in _messages(original, key))
            if has_reasoning and "reasoning_style" not in options:
                warnings["REASONING_STYLE_DEFAULTED"] = "No model reasoning style was supplied; inline <think> delimiters are used by default."
            if has_reasoning and options.get("reasoning_style") == "harmony" and (fmt in {"llama-factory", "ms-swift", "openai-ft", "alpaca", "sharegpt"} or (fmt == "axolotl" and typ != "sft")):
                warnings["REASONING_INLINE_OR_DROPPED"] = "This format cannot retain a separate Harmony thinking field; reasoning is inlined in message text."
            for code, detail in losses:
                warnings[code] = detail
                warning_rows.setdefault(code, []).append(str(original["id"]) if original.get("id") else f"row:{row_index + 1}")
            split = original.get("split", "train") if split_enabled else "train"
            if split not in spools: split = "train"
            spools[split].write(json.dumps(rendered, ensure_ascii=False, separators=(",", ":")).encode() + b"\n")
            counts[split] += 1
        if fmt in {"alpaca", "sharegpt"}:
            warnings["REASONING_INLINE_OR_DROPPED"] = "Legacy formats do not preserve every canonical field; see losses.json for detected losses."
        if fmt in {"axolotl", "trl", "llama-factory", "unsloth"}:
            warnings["MODEL_TEMPLATE_REVIEW"] = "Verify that the generated framework configuration and model template match the installed trainer version before training."
        if fmt == "unsloth" and (counts["validation"] or counts["test"]):
            warnings["UNSLOTH_SPLITS_IGNORED"] = "DataForge exports validation/test files, but the reference Unsloth script trains on train only and does not evaluate those splits."
        warning_items = []
        for code, detail in sorted(warnings.items()):
            item = {"code": code, "detail": detail, "detail_en": detail, "detail_ru": WARNING_RU.get(code, detail)}
            affected = warning_rows.get(code, [])
            if affected:
                item.update(affected_count=len(affected), sample_ids=list(dict.fromkeys(affected))[:5])
            warning_items.append(item)
        project_name = re.sub(r"[^A-Za-z0-9_-]+", "_", str(project.get("name") or "dataset")).strip("_") or "dataset"
        slug = project_name.lower()
        with zipfile.ZipFile(artifact, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for split, spool in spools.items():
                if split != "train" and (not split_enabled or counts[split] == 0): continue
                spool.seek(0)
                data_ext = fmt if fmt in {"json", "jsonl"} else "jsonl"
                with archive.open(f"data/{split}.{data_ext}", "w") as member:
                    if fmt == "json":
                        member.write(b"[")
                        first = True
                        for line in spool:
                            if not first: member.write(b",")
                            member.write(line.rstrip(b"\r\n"))
                            first = False
                        member.write(b"]")
                    else:
                        while chunk := spool.read(1024 * 1024): member.write(chunk)
            if fmt == "axolotl":
                entries = {"sft": "type: chat_template\n    field_messages: messages", "dpo": "type: user_defined.default\n    field_prompt: prompt\n    field_chosen: chosen\n    field_rejected: rejected", "kto": "type: user_defined.default\n    field_prompt: prompt\n    field_completion: completion\n    field_label: label", "rl": "type: user_defined.default\n    field_prompt: prompt"}
                rl = "\nrl: dpo" if typ == "dpo" else "\nrl: kto" if typ == "kto" else "\nrl: grpo" if typ == "rl" else ""
                config_text = f"base_model: {yaml_model_id}\nmodel_type: AutoModelForCausalLM\ntokenizer_type: AutoTokenizer\nload_in_4bit: true\nadapter: qlora\nlora_r: 32\nlora_alpha: 64\nlora_dropout: 0.05\nlora_target_modules: [q_proj, k_proj, v_proj, o_proj, gate_proj, up_proj, down_proj]\nsequence_len: {int(options.get('max_length', 4096))}\ndatasets:\n  - path: ./data/train.jsonl\n    {entries[typ].replace(chr(10), chr(10) + '    ')}\nnum_epochs: 3\nmicro_batch_size: 2\ngradient_accumulation_steps: 4\nlearning_rate: 0.0002\nlr_scheduler: cosine\nwarmup_ratio: 0.1\nbf16: auto\ngradient_checkpointing: true\nflash_attention: true\nlogging_steps: 10\noutput_dir: ./outputs{rl}\n"
                if typ == "sft" and counts["validation"]:
                    config_text += "test_datasets:\n  - path: ./data/validation.jsonl\n    split: train\n    type: chat_template\n    field_messages: messages\nval_set_size: 0\n"
                elif typ == "sft":
                    config_text += "chat_template: tokenizer_default\nsample_packing: true\nval_set_size: 0.05\n"
                elif typ == "kto":
                    config_text += "remove_unused_columns: false\n"
                if typ == "rl":
                    config_text += "# Add a task-specific trl.reward_funcs section before training.\n"
                archive.writestr("axolotl.yaml", config_text)
            elif fmt in {"trl", "unsloth"}:
                archive.writestr("train.py", _trl_script(fmt, typ, options, counts["validation"] > 0))
            elif fmt == "llama-factory":
                info = {}
                for split in ("train", "validation", "test"):
                    if split == "train" or counts[split] > 0:
                        key = slug if split == "train" else f"{slug}_{split}"
                        columns = {"messages": "messages"}
                        if typ == "dpo": columns.update(chosen="chosen", rejected="rejected")
                        if typ == "kto": columns["kto_tag"] = "label"
                        if has_tools: columns["tools"] = "tools"
                        info[key] = {"file_name": f"data/{split}.jsonl", "formatting": "sharegpt", "columns": columns, "tags": {"role_tag": "role", "content_tag": "content", "user_tag": "user", "assistant_tag": "assistant", "system_tag": "system", "observation_tag": "tool", "function_tag": "function_call"}, **({"ranking": True} if typ == "dpo" else {})}
                archive.writestr("dataset_info.json", json.dumps(info, ensure_ascii=False, indent=2))
                stage = "dpo" if typ == "dpo" else typ if typ == "kto" else "sft"
                template = LLAMA_FACTORY_TEMPLATES.get(options.get("template_family"), "default")
                config = f"model_name_or_path: {yaml_model_id}\ntrust_remote_code: true\nstage: {stage}\ndo_train: true\nfinetuning_type: lora\nlora_rank: 32\nlora_alpha: 64\nlora_dropout: 0.05\nlora_target: all\ndataset: {slug}\ndataset_dir: .\ntemplate: {template}\ncutoff_len: {int(options.get('max_length', 4096))}\nper_device_train_batch_size: 2\ngradient_accumulation_steps: 4\nnum_train_epochs: 3\nlearning_rate: 0.0002\nlr_scheduler_type: cosine\nwarmup_ratio: 0.1\nbf16: true\ngradient_checkpointing: true\nlogging_steps: 10\noutput_dir: ./outputs\n"
                if counts["validation"]: config += f"eval_dataset: {slug}_validation\n"
                if typ == "dpo": config += "pref_beta: 0.1\npref_loss: sigmoid\n"
                archive.writestr("llamafactory.yaml", config)
            if fmt == "axolotl" and typ == "rl":
                warnings["REWARD_FUNCTION_REQUIRED"] = "Axolotl GRPO requires a reward function; add the task-specific reward callback before training."
            readme_ext = fmt if fmt in {"json", "jsonl"} else "jsonl"
            readme_files = [f"`data/{split}.{readme_ext}`" for split in ("train", "validation", "test") if split == "train" or (split_enabled and counts[split] > 0)]
            readme = f"# {fmt} export\n\nDataset type: {typ}\nRows: {sum(counts.values())}\n\nData: {', '.join(readme_files)}\n"
            if fmt == "axolotl":
                readme += '\nInstall and train with Axolotl 0.17:\n\n```sh\npip install "axolotl[flash-attn]==0.17.*"\naxolotl preprocess axolotl.yaml\naxolotl train axolotl.yaml\n```\n'
                if typ == "rl": readme += "\nGRPO requires a task-specific reward function; configure it before training.\n"
            elif fmt == "trl":
                readme += '\nInstall and train with TRL 1.5.1:\n\n```sh\npip install "trl==1.5.1" peft datasets accelerate\npython train.py\n```\n'
            elif fmt == "llama-factory":
                readme += '\nKeep `dataset_info.json` beside `llamafactory.yaml`. Train with LLaMA-Factory 0.9.5:\n\n```sh\npip install "llamafactory==0.9.5"\nllamafactory-cli train llamafactory.yaml\n```\nVerify that the template matches the selected base model.\n'
            elif fmt == "unsloth":
                readme += '\nInstall and train with Unsloth 2026.6:\n\n```sh\npip install "unsloth==2026.6.*"\npython train.py\n```\n'
            elif fmt == "ms-swift":
                trainer = "sft" if typ == "sft" else "rlhf --rlhf_type dpo" if typ == "dpo" else "rlhf --rlhf_type kto" if typ == "kto" else "rlhf --rlhf_type grpo --reward_funcs accuracy"
                readme += f"\nRun with MS-SWIFT 4.3:\n\n```sh\nswift {trainer} --model {shlex.quote(model_id if model_id != 'REPLACE_WITH_BASE_MODEL' else '<base-model>')} --dataset data/train.jsonl --train_type lora --lora_rank 32 --lora_alpha 64 --num_train_epochs 3 --learning_rate 2e-4 --output_dir outputs\n```\n"
            elif fmt == "openai-ft":
                readme += "\nUpload the JSONL data using the OpenAI fine-tuning workflow. Confirm that the selected model accepts the emitted message fields.\n"
            archive.writestr("README.md", readme)
            archive.writestr("metadata.json", json.dumps({"format": fmt, "dataset_type": typ, "statuses": options.get("statuses", ["ready"]), "counts_by_split": counts, "project_id": project.get("id")}, ensure_ascii=False, indent=2))
            archive.writestr("losses.json", json.dumps({"warnings": warning_items}, ensure_ascii=False, indent=2))
        return "zip", warning_items
    finally:
        for spool in spools.values(): spool.close()
