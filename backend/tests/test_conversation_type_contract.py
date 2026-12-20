import unittest

from pydantic import ValidationError

from app.schemas import ConversationCreate, ConversationWrite, validate_conversation_data


class ConversationTypeContractTests(unittest.TestCase):
    def test_sft_legacy_shape_is_unchanged(self):
        record = {"type": "sft", "messages": [{"role": "user", "content": "question"}]}
        self.assertIs(validate_conversation_data(record), record)
        self.assertEqual(ConversationCreate(data=record).data, record)

    def test_dpo_uses_shared_prompt_and_chosen_rejected_message_arrays(self):
        record = {"type": "preference", "messages": [], "chosen": [], "rejected": []}
        self.assertEqual(validate_conversation_data(record), record)
        for missing in ("chosen", "rejected"):
            invalid = dict(record)
            del invalid[missing]
            with self.assertRaisesRegex(ValueError, f"requires {missing}"):
                validate_conversation_data(invalid)

    def test_kto_requires_explicit_boolean_and_accepts_false(self):
        record = {"type": "kto", "messages": [], "completion": [], "label": False}
        self.assertEqual(validate_conversation_data(record), record)
        for label in (None, 0, "false"):
            invalid = {**record, "label": label}
            with self.assertRaisesRegex(ValueError, "boolean label"):
                validate_conversation_data(invalid)
        invalid = dict(record)
        del invalid["label"]
        with self.assertRaisesRegex(ValueError, "boolean label"):
            validate_conversation_data(invalid)

    def test_rl_answer_allows_empty_string_and_rejects_non_text(self):
        record = {"type": "rl", "messages": [], "answer": ""}
        self.assertEqual(validate_conversation_data(record), record)
        with self.assertRaisesRegex(ValueError, "answer text"):
            validate_conversation_data({"type": "rl", "messages": [], "answer": None})

    def test_write_schema_runs_type_specific_validation(self):
        with self.assertRaises(ValidationError):
            ConversationWrite(lease_token="x", expected_version=1, status="draft", data={"type": "kto", "messages": [], "completion": [], "label": 0})


if __name__ == "__main__":
    unittest.main()
