import json
import tempfile
import unittest
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from app.main import job_out

from app import exporters


def message(role, content, **fields):
    return {"role": role, "content": content, **fields}


def examples():
    """Small readable records that exercise fields used by server renderers."""
    common = {
        "messages": [
            message("system", "Be exact."),
            message("user", "Compute 2 + 2.", weight=0),
            message("assistant", "Let me calculate.", reasoning="Add two and two.", weight=0),
            message("assistant", "4", weight=1),
            message("assistant", "", tool_calls=[{"id": "call-1", "name": "calculator", "arguments": {"x": 2}}]),
            message("tool", "4", tool_call_id="call-1", name="calculator"),
        ],
        "tools": [{"type": "function", "function": {"name": "calculator", "parameters": {"type": "object"}}}],
        "split": "train",
    }
    return {
        "sft": {**common, "type": "sft"},
        "dpo": {**common, "messages": [message("system", "Be exact."), message("user", "Compute 2 + 2.")], "chosen": [message("assistant", "4", reasoning="The sum is four.")], "rejected": [message("assistant", "5")], "type": "dpo"},
        "kto": {**common, "type": "kto", "completion": [message("assistant", "4")], "label": True},
        "rl": {**common, "type": "rl", "answer": "4"},
    }


class ServerExportFormatTests(unittest.TestCase):
    supported = {
        "json": {"sft", "dpo", "kto", "rl"}, "jsonl": {"sft", "dpo", "kto", "rl"},
        "axolotl": {"sft", "dpo", "kto", "rl"}, "trl": {"sft", "dpo", "kto", "rl"},
        "llama-factory": {"sft", "dpo", "kto"}, "ms-swift": {"sft", "dpo", "kto", "rl"},
        "unsloth": {"sft", "dpo", "kto", "rl"}, "openai-ft": {"sft", "dpo"},
        "alpaca": {"sft", "dpo"}, "sharegpt": {"sft"},
    }

    def export(self, fmt, typ, records, options=None):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "export.bin"
            artifact_type, warnings = exporters.write_bundle(records, fmt, typ, options or {}, {"id": "p1", "name": "Tiny corpus"}, path)
            if artifact_type == "zip":
                with zipfile.ZipFile(path) as archive:
                    return artifact_type, warnings, {name: archive.read(name) for name in archive.namelist()}
            return artifact_type, warnings, {fmt: path.read_bytes()}

    def test_every_supported_format_and_type_renders_nonempty_records(self):
        records = examples()
        for fmt in exporters.FORMATS:
            for typ in exporters.TYPES:
                with self.subTest(format=fmt, dataset_type=typ):
                    if typ not in self.supported[fmt]:
                        with self.assertRaisesRegex(ValueError, "FORMAT_UNSUPPORTED"):
                            exporters.validate(fmt, typ)
                        continue
                    artifact_type, _, files = self.export(fmt, typ, [records[typ]], {"dataset_type": typ})
                    if fmt in {"json", "jsonl"}:
                        parsed = json.loads(files[fmt]) if fmt == "json" else json.loads(files[fmt].splitlines()[0])
                        self.assertTrue(parsed)
                        if fmt == "jsonl" and typ == "dpo":
                            self.assertEqual(parsed["type"], "preference")
                            self.assertEqual(parsed["rejected"][0]["content"], "5")
                    else:
                        self.assertEqual(artifact_type, "zip")
                        data = json.loads(files["data/train.jsonl"].splitlines()[0])
                        self.assertTrue(data)
                        self.assertIn("metadata.json", files)
                        self.assertIn("losses.json", files)

    def test_framework_rows_keep_type_specific_fields_where_the_shape_supports_them(self):
        for fmt, types in self.supported.items():
            if fmt in {"json", "jsonl", "sharegpt", "alpaca"}:
                continue
            for typ in types:
                with self.subTest(format=fmt, dataset_type=typ):
                    _, _, files = self.export(fmt, typ, [examples()[typ]], {"include_reasoning": False})
                    row = json.loads(files["data/train.jsonl"].splitlines()[0])
                    if fmt in {"axolotl", "trl", "unsloth"}:
                        if typ == "dpo":
                            if fmt == "axolotl":
                                self.assertEqual(row["chosen"], "4")
                                self.assertEqual(row["rejected"], "5")
                            else:
                                self.assertEqual(row["chosen"][0]["content"], "4")
                                self.assertEqual(row["rejected"][0]["content"], "5")
                        elif typ == "kto":
                            self.assertEqual(row["label"], True)
                            self.assertEqual(row["completion"] if fmt == "axolotl" else row["completion"][0]["content"], "4")
                        elif typ == "rl":
                            self.assertEqual(row["answer"], "4")
                        else:
                            self.assertEqual(row["messages"][1]["role"], "user")
                            self.assertEqual(row["messages"][4]["tool_calls"][0]["function"]["name"], "calculator")
                        self.assertIn("axolotl.yaml" if fmt == "axolotl" else "train.py", files)
                    elif fmt == "llama-factory":
                        if typ == "dpo":
                            self.assertEqual(row["chosen"], {"role": "assistant", "content": "4"})
                            self.assertEqual(row["rejected"]["content"], "5")
                            info = json.loads(files["dataset_info.json"])
                            self.assertTrue(info["tiny_corpus"]["ranking"])
                        elif typ == "kto":
                            self.assertEqual(row["label"], True)
                            self.assertIn("4", row["messages"][-1]["content"])
                        else:
                            self.assertEqual(row["messages"][1]["role"], "user")
                        self.assertIn("llamafactory.yaml", files)
                    elif fmt == "ms-swift":
                        if typ == "dpo":
                            self.assertEqual(row["rejected_response"], "5")
                            self.assertIn("4", row["messages"][-1]["content"])
                        elif typ == "kto":
                            self.assertEqual(row["label"], True)
                            self.assertIn("4", row["messages"][-1]["content"])
                        elif typ == "rl":
                            self.assertEqual(row["solution"], "4")
                    elif fmt == "openai-ft":
                        if typ == "dpo":
                            self.assertIn("4", row["preferred_output"][0]["content"])
                            self.assertEqual(row["non_preferred_output"][0]["content"], "5")
                        else:
                            self.assertEqual(row["messages"][1]["role"], "user")

    def test_canonical_serialization_preserves_fields_and_applies_options(self):
        for fmt in ("json", "jsonl"):
            for typ, source in examples().items():
                with self.subTest(format=fmt, dataset_type=typ):
                    _, _, files = self.export(fmt, typ, [source], {"dataset_type": typ, "reasoning_style": "harmony"})
                    row = json.loads(files[fmt]) if fmt == "json" else json.loads(files[fmt].splitlines()[0])
                    if fmt == "json":
                        row = row[0]
                    self.assertEqual(row["type"], "preference" if typ == "dpo" else typ)
                    self.assertEqual([m["role"] for m in row["messages"]], [m["role"] for m in source["messages"]])
                    self.assertEqual(row["messages"][0]["content"], "Be exact.")
                    if typ == "sft":
                        self.assertEqual(row["messages"][2]["thinking"], "Add two and two.")
                    if typ == "sft":
                        self.assertEqual(row["messages"][1]["weight"], 0)
                        self.assertEqual(row["messages"][4]["tool_calls"][0]["function"]["name"], "calculator")
                        self.assertEqual(row["messages"][5]["tool_call_id"], "call-1")
                    self.assertEqual(row.get("chosen", [{}])[0].get("thinking"), "The sum is four." if typ == "dpo" else None)

    def test_unavailable_combinations_are_rejected(self):
        for fmt, dataset_types in (("llama-factory", {"rl"}), ("openai-ft", {"kto", "rl"}), ("alpaca", {"kto", "rl"}), ("sharegpt", {"dpo", "kto", "rl"})):
            for typ in dataset_types:
                with self.subTest(format=fmt, dataset_type=typ), self.assertRaisesRegex(ValueError, "FORMAT_UNSUPPORTED"):
                    exporters.validate(fmt, typ)

    def test_splits_and_unsloth_warning_match_emitted_zip(self):
        records = []
        for split in ("train", "validation", "test"):
            record = examples()["sft"]
            record["split"] = split
            record["messages"][1]["content"] = f"marker-{split}"
            records.append(record)
        _, warnings, files = self.export("unsloth", "sft", records, {"split_files": True})
        self.assertEqual({"data/train.jsonl", "data/validation.jsonl", "data/test.jsonl"}, {name for name in files if name.startswith("data/")})
        for split in ("train", "validation", "test"):
            rows = [json.loads(line) for line in files[f"data/{split}.jsonl"].splitlines()]
            self.assertEqual([f"marker-{split}"], [row["messages"][1]["content"] for row in rows])
        self.assertIn("UNSLOTH_SPLITS_IGNORED", {item["code"] for item in warnings})

    def test_kto_labels_preserve_boolean_and_skip_absent_for_trainers(self):
        records = [
            {"id": "same-id", "messages": [message("user", "Q")], "completion": [message("assistant", "yes")], "label": True},
            {"id": "same-id", "messages": [message("user", "Q")], "completion": [message("assistant", "no")], "label": False},
            {"id": "same-id", "messages": [message("user", "Q")], "completion": [message("assistant", "unknown")]},
            {"id": "same-id", "messages": [message("user", "Q")], "completion": [message("assistant", "unknown too")]},
            {"messages": [message("user", "Q")], "completion": [message("assistant", "unknown without id")]},
        ]
        for fmt in ("json", "jsonl"):
            _, warnings, files = self.export(fmt, "kto", records)
            rows = json.loads(files[fmt]) if fmt == "json" else [json.loads(line) for line in files[fmt].splitlines()]
            self.assertEqual([row.get("label", "absent") for row in rows], [True, False, "absent", "absent", "absent"])
            self.assertNotIn("KTO_LABEL_MISSING_SKIPPED", {item["code"] for item in warnings})
        for fmt in ("axolotl", "trl", "llama-factory", "ms-swift", "unsloth"):
            _, warnings, files = self.export(fmt, "kto", records)
            rows = [json.loads(line) for line in files["data/train.jsonl"].splitlines()]
            self.assertEqual([row["label"] for row in rows], [True, False])
            warning = next(item for item in warnings if item["code"] == "KTO_LABEL_MISSING_SKIPPED")
            self.assertEqual(warning["affected_count"], 3)
            self.assertEqual(warning["sample_ids"], ["same-id", "row:5"])
            self.assertIn("label=false", warning["detail_en"])
            self.assertTrue(warning["detail_ru"])
        _, warnings, files = self.export("trl", "kto", records[2:])
        warning = next(item for item in warnings if item["code"] == "KTO_LABEL_MISSING_SKIPPED")
        self.assertEqual(warning["affected_count"], 3)
        self.assertEqual([line for line in files["data/train.jsonl"].splitlines() if line], [])
        self.assertIn("was skipped", warning["detail_en"])

    def test_trl_mask_warning_requires_zero_weight_and_keeps_weight_metadata(self):
        for weight in (0, 1):
            with self.subTest(weight=weight):
                source = {"id": f"weight-{weight}", "messages": [message("assistant", "answer", weight=weight)]}
                _, warnings, files = self.export("trl", "sft", [source])
                codes = {item["code"] for item in warnings}
                row = json.loads(files["data/train.jsonl"].splitlines()[0])
                self.assertEqual(row["messages"][0]["weight"], weight)
                self.assertEqual("TRL_LOSS_MASKS_NOT_APPLIED" in codes, weight == 0)
                if weight == 0:
                    warning = next(item for item in warnings if item["code"] == "TRL_LOSS_MASKS_NOT_APPLIED")
                    self.assertIn("metadata", warning["detail_en"])
                    self.assertIn("weight: 0", warning["detail_en"])
                    self.assertIn("метаданные", warning["detail_ru"])
                    self.assertIn("weight: 0", warning["detail_ru"])
                _, canonical_warnings, canonical_files = self.export("jsonl", "sft", [source], {"dataset_type": "sft"})
                canonical = json.loads(canonical_files["jsonl"].splitlines()[0])
                self.assertEqual(canonical["messages"][0]["weight"], weight)
                self.assertNotIn("TRL_LOSS_MASKS_NOT_APPLIED", {item["code"] for item in canonical_warnings})

        _, other_format_warnings, _ = self.export("llama-factory", "sft", [{"messages": [message("assistant", "answer", weight=1)]}])
        self.assertIn("LOSS_MASKS_DROPPED", {item["code"] for item in other_format_warnings})

    def test_trl_sft_script_uses_safe_nonpacked_256_config(self):
        _, _, files = self.export("trl", "sft", [examples()["sft"]], {"max_length": 256})
        script = files["train.py"].decode()
        self.assertIn("MAX_LENGTH = 256", script)
        self.assertIn("max_length=MAX_LENGTH, packing=False", script)
        self.assertNotIn("packing=True", script)

    def test_missing_rl_answer_is_reported_bilingually(self):
        rl = {"id": "rl-row-3", "messages": [message("user", "Question")]}
        _, rl_warnings, _ = self.export("trl", "rl", [rl])
        answer_warning = next(item for item in rl_warnings if item["code"] == "RL_ANSWER_MISSING")
        self.assertIn("field is empty", answer_warning["detail_en"])
        self.assertIn("будет пустым", answer_warning["detail_ru"])
        self.assertEqual(answer_warning["sample_ids"], ["rl-row-3"])

    def test_alpaca_dpo_reports_rejected_loss_and_keeps_chosen(self):
        source = {**examples()["dpo"], "id": "conversation-visible-17", "messages": [message("system", "Be exact."), message("user", "Compute 2 + 2.")]}
        _, warnings, files = self.export("alpaca", "dpo", [source])
        row = json.loads(files["data/train.jsonl"].splitlines()[0])
        self.assertIn("4", row["output"])
        self.assertIn("ALPACA_DPO_REJECTED_DROPPED", {item["code"] for item in warnings})
        warning = next(item for item in warnings if item["code"] == "ALPACA_DPO_REJECTED_DROPPED")
        self.assertIn("rejected continuation is omitted", warning["detail_en"])
        self.assertIn("Отклонённый вариант пропускается", warning["detail_ru"])
        self.assertEqual(warning["affected_count"], 1)
        self.assertEqual(warning["sample_ids"], ["conversation-visible-17"])
        report_warning = next(item for item in json.loads(files["losses.json"])["warnings"] if item["code"] == warning["code"])
        self.assertEqual(report_warning, warning)

    def test_normal_export_warnings_are_whitelisted_into_job_report_contract(self):
        source = {**examples()["kto"], "id": "visible-row-1"}
        source.pop("label")
        _, warnings, files = self.export("trl", "kto", [source])
        archive_warning = next(item for item in json.loads(files["losses.json"])["warnings"] if item["code"] == "KTO_LABEL_MISSING_SKIPPED")
        now = datetime.now(timezone.utc)
        row = SimpleNamespace(id="job-1", project_id="project-1", kind="export", state="succeeded", progress=100,
                              report={"warnings": [warnings[0] | {"internal_secret": "must not escape"}]}, error_code=None,
                              created_at=now, updated_at=now, finished_at=now)
        report = job_out(row).report
        self.assertEqual(report.warnings[0].model_dump(exclude_none=True), archive_warning)
        self.assertEqual(report.warnings[0].sample_ids, ["visible-row-1"])
        self.assertEqual(set(report.warnings[0].model_dump()), {"code", "detail", "detail_en", "detail_ru", "affected_count", "sample_ids"})
        self.assertNotIn("internal_secret", report.warnings[0].model_dump())

    def test_alpaca_dpo_uses_chosen_after_assistant_turn_in_prompt(self):
        source = {"type": "dpo", "messages": [message("user", "Question"), message("assistant", "Earlier context")], "chosen": [message("assistant", "Preferred")], "rejected": [message("assistant", "Rejected")]}
        _, warnings, files = self.export("alpaca", "dpo", [source])
        row = json.loads(files["data/train.jsonl"].splitlines()[0])
        self.assertEqual(row["output"], "Preferred")
        self.assertNotIn("Rejected", json.dumps(row))
        self.assertIn("ALPACA_DPO_REJECTED_DROPPED", {item["code"] for item in warnings})
        self.assertIn("ALPACA_DPO_REJECTED_DROPPED", {item["code"] for item in json.loads(files["losses.json"])["warnings"]})

    def test_alpaca_sft_keeps_first_assistant(self):
        source = {"messages": [message("user", "Question"), message("assistant", "First"), message("assistant", "Second")]}
        _, _, files = self.export("alpaca", "sft", [source])
        row = json.loads(files["data/train.jsonl"].splitlines()[0])
        self.assertEqual(row["output"], "First")

    def test_sharegpt_sft_retains_role_order_and_warns_for_lost_fields(self):
        _, warnings, files = self.export("sharegpt", "sft", [examples()["sft"]])
        row = json.loads(files["data/train.jsonl"].splitlines()[0])
        self.assertEqual([item["from"] for item in row["conversations"]], ["system", "human", "gpt", "gpt", "gpt", "observation"])
        codes = {item["code"] for item in warnings}
        self.assertTrue({"TOOLS_FLATTENED", "TOOL_CALL_IDS_DROPPED", "LOSS_MASKS_DROPPED"}.issubset(codes))


if __name__ == "__main__":
    unittest.main()
