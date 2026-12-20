from __future__ import annotations
from pathlib import Path
from datasets import load_dataset
import trl
from trl import SFTConfig, SFTTrainer, DPOConfig, DPOTrainer, GRPOConfig, GRPOTrainer
from trl.experimental.kto import KTOConfig, KTOTrainer

HERE = Path(__file__).resolve().parent
EXPECTED = {
    'sft': ({'messages'}, SFTConfig, SFTTrainer),
    'dpo': ({'prompt', 'chosen', 'rejected'}, DPOConfig, DPOTrainer),
    'kto': ({'prompt', 'completion', 'label'}, KTOConfig, KTOTrainer),
    'rl': ({'prompt', 'answer'}, GRPOConfig, GRPOTrainer),
}
print(f'TRL {trl.__version__}')
for kind, (required, config, trainer) in EXPECTED.items():
    path = HERE / 'generated' / f'trl-{kind}' / 'data' / 'train.jsonl'
    dataset = load_dataset('json', data_files=str(path), split='train')
    assert required <= set(dataset.column_names), (kind, dataset.column_names)
    assert len(dataset) == 1
    print(f'{kind}: actual load_dataset JSON read passed; {trainer.__name__}/{config.__name__} imports passed; columns={dataset.column_names}')
