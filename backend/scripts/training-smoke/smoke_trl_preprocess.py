from __future__ import annotations
from pathlib import Path
import tempfile

from datasets import Dataset, load_dataset
from tokenizers import Tokenizer
from tokenizers.models import WordLevel
from tokenizers.pre_tokenizers import WhitespaceSplit
from transformers import GPT2Config, GPT2LMHeadModel, PreTrainedTokenizerFast
from trl import DPOConfig, DPOTrainer, SFTConfig, SFTTrainer
from trl.experimental.kto import KTOConfig, KTOTrainer

HERE = Path(__file__).resolve().parent
DATA = HERE / 'generated' / 'trl-sft' / 'data' / 'train.jsonl'
DPO_DATA = HERE / 'generated' / 'trl-dpo' / 'data' / 'train.jsonl'
KTO_DATA = HERE / 'generated' / 'trl-kto' / 'data' / 'train.jsonl'

# Deterministic local WordLevel tokenizer; no model/tokenizer hub access.
vocab = {'[PAD]': 0, '[UNK]': 1, '[BOS]': 2, '[EOS]': 3}
for word in 'system user assistant tool Follow the synthetic task Compute 2 + 2 and show path I will use a calculator add a b 4 The tool returned four think'.split():
    if word not in vocab:
        vocab[word] = len(vocab)
backend = Tokenizer(WordLevel(vocab=vocab, unk_token='[UNK]'))
backend.pre_tokenizer = WhitespaceSplit()
tokenizer = PreTrainedTokenizerFast(tokenizer_object=backend, unk_token='[UNK]', pad_token='[PAD]', bos_token='[BOS]', eos_token='[EOS]')
tokenizer.chat_template = "{% for message in messages %}{{ message['role'] }} {{ message['content'] }} {% endfor %}assistant"

def new_model():
    return GPT2LMHeadModel(GPT2Config(vocab_size=len(vocab), n_positions=512, n_ctx=512, n_embd=32, n_layer=1, n_head=2, bos_token_id=2, eos_token_id=3, pad_token_id=0))

with tempfile.TemporaryDirectory(prefix='codataforge-trl-') as temp:
    sft = load_dataset('json', data_files=str(DATA), split='train')
    sft_trainer = SFTTrainer(model=new_model(), args=SFTConfig(output_dir=str(Path(temp)/'sft'), max_length=256, packing=False, report_to='none', use_cpu=True, per_device_train_batch_size=1), train_dataset=sft, processing_class=tokenizer)
    sft_row = sft_trainer.train_dataset[0]
    sft_batch = sft_trainer.data_collator([sft_row])
    assert {'input_ids', 'labels'} <= set(sft_batch)
    assert sft_batch['input_ids'].shape[0] == 1
    zero_message_ids = tokenizer.encode('system Follow the synthetic task.', add_special_tokens=False)
    input_ids = sft_batch['input_ids'][0].tolist()
    labels = sft_batch['labels'][0].tolist()
    start = next((i for i in range(len(input_ids) - len(zero_message_ids) + 1) if input_ids[i:i + len(zero_message_ids)] == zero_message_ids), -1)
    assert start >= 0 and any(message.get('weight') == 0 for message in sft[0]['messages'])
    # The non-packed collator ignores message weights: body tokens from this weight=0 turn remain labels.
    assert labels[start + 1:start + len(zero_message_ids)] == input_ids[start + 1:start + len(zero_message_ids)]
    active = len(input_ids)
    labelled = sum(label != -100 for label in labels)
    print(f'TRL SFT non-packed formatting + official collator passed: active labels={labelled}/{active}; weight=0 system body tokens remain labelled')

    dpo = load_dataset('json', data_files=str(DPO_DATA), split='train')
    dpo_trainer = DPOTrainer(model=new_model(), ref_model=new_model(), args=DPOConfig(output_dir=str(Path(temp)/'dpo'), max_length=256, report_to='none', use_cpu=True, per_device_train_batch_size=1), train_dataset=dpo, processing_class=tokenizer)
    dpo_row = dpo_trainer.train_dataset[0]
    assert {'prompt_ids', 'chosen_ids', 'rejected_ids'} <= set(dpo_row)
    assert dpo_row['chosen_ids'] and dpo_row['rejected_ids']
    print('TRL DPO preprocessing passed:', sorted(dpo_row))

    kto = load_dataset('json', data_files=str(KTO_DATA), split='train')
    second = dict(kto[0]); second['label'] = False
    kto = Dataset.from_list([kto[0], second])
    kto_trainer = KTOTrainer(model=new_model(), ref_model=new_model(), args=KTOConfig(output_dir=str(Path(temp)/'kto'), max_length=256, report_to='none', use_cpu=True, per_device_train_batch_size=2), train_dataset=kto, processing_class=tokenizer)
    kto_row = kto_trainer.train_dataset[0]
    assert {'prompt_ids', 'completion_ids', 'label'} <= set(kto_row)
    assert kto_row['completion_ids']
    print('TRL KTO preprocessing passed:', sorted(kto_row))
