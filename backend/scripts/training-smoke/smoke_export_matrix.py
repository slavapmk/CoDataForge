from __future__ import annotations
import itertools, json, sys, tempfile, zipfile
from pathlib import Path
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
from app.exporters import FORMATS, TYPES, UNSUPPORTED, validate, write_bundle

OUT = HERE / 'generated'
OUT.mkdir(exist_ok=True)
BASE = {
  'id':'synthetic-one', 'split':'train',
  'messages':[
    {'role':'system','content':'Follow the synthetic task.','weight':0},
    {'role':'user','content':'Compute 2 + 2 and show the tool path.','weight':1},
    {'role':'assistant','content':'','reasoning':'I will use a calculator.','tool_calls':[{'id':'call-1','type':'function','function':{'name':'add','arguments':'{"a":2,"b":2}'}}]},
    {'role':'tool','content':'4','tool_call_id':'call-1'},
    {'role':'assistant','content':'4','reasoning':'The tool returned four.','weight':1}
  ],
  'chosen':[{'role':'assistant','content':'4','reasoning':'Chosen reasoning.','weight':1}],
  'rejected':[{'role':'assistant','content':'5','reasoning':'Rejected reasoning.','weight':1}],
  'completion':[{'role':'assistant','content':'4','reasoning':'KTO reasoning.','weight':1}],
  'label':True, 'answer':'4',
  'tools':[{'type':'function','function':{'name':'add','description':'Add numbers','parameters':{'type':'object','properties':{'a':{'type':'integer'},'b':{'type':'integer'}},'required':['a','b']}}}]
}
OPTIONS={'split_files':True,'include_reasoning':True,'include_system':True,'reasoning_style':'inline','target_model_id':'SYNTHETIC_NO_DOWNLOAD','max_length':256}
PROJECT={'name':'synthetic-training-smoke'}
records=[]
for fmt, typ in itertools.product(sorted(FORMATS), sorted(TYPES)):
    if typ in UNSUPPORTED.get(fmt,set()): continue
    validate(fmt,typ)
    artifact=OUT / f'{fmt}-{typ}.zip'
    if fmt in {'json','jsonl'}:
        # write_bundle's compact single-file route is the production JSON/JSONL route.
        dest=OUT / f'{fmt}-{typ}.{fmt}'
        write_bundle([BASE],fmt,typ,{**OPTIONS,'split_files':False,'dataset_type':typ},PROJECT,dest)
        row=json.loads(dest.read_text(encoding='utf-8'))[0] if fmt=='json' else json.loads(dest.read_text(encoding='utf-8').splitlines()[0])
        files=[dest.name]
    else:
        name,warnings=write_bundle([BASE],fmt,typ,OPTIONS,PROJECT,artifact)
        assert name=='zip', (fmt,typ,name)
        with zipfile.ZipFile(artifact) as z:
            files=z.namelist(); datafile=next(n for n in files if n.startswith('data/train.'))
            row=json.loads(z.read(datafile).decode('utf-8').splitlines()[0])
        assert row, (fmt,typ)
    required = {
        'json': {'sft': {'messages'}, 'dpo': {'messages', 'chosen', 'rejected'}, 'kto': {'messages', 'completion', 'label'}, 'rl': {'messages', 'answer'}},
        'jsonl': {'sft': {'messages'}, 'dpo': {'messages', 'chosen', 'rejected'}, 'kto': {'messages', 'completion', 'label'}, 'rl': {'messages', 'answer'}},
        'trl': {'sft': {'messages'}, 'dpo': {'prompt', 'chosen', 'rejected'}, 'kto': {'prompt', 'completion', 'label'}, 'rl': {'prompt', 'answer'}},
        'axolotl': {'sft': {'messages'}, 'dpo': {'prompt', 'chosen', 'rejected'}, 'kto': {'prompt', 'completion', 'label'}, 'rl': {'prompt', 'answer'}},
        'unsloth': {'sft': {'messages'}, 'dpo': {'prompt', 'chosen', 'rejected'}, 'kto': {'prompt', 'completion', 'label'}, 'rl': {'prompt', 'answer'}},
        'llama-factory': {'sft': {'messages'}, 'dpo': {'messages', 'chosen', 'rejected'}, 'kto': {'messages', 'label'}},
        'ms-swift': {'sft': {'messages'}, 'dpo': {'messages', 'rejected_response'}, 'kto': {'messages', 'label'}, 'rl': {'messages', 'solution'}},
        'openai-ft': {'sft': {'messages'}, 'dpo': {'input', 'preferred_output', 'non_preferred_output'}},
        'alpaca': {'sft': {'instruction', 'input', 'output'}, 'dpo': {'instruction', 'input', 'output'}},
        'sharegpt': {'sft': {'conversations'}},
    }[fmt][typ]
    assert required <= set(row), (fmt, typ, required, set(row))
    if fmt=='trl':
        code=zipfile.ZipFile(artifact).read('train.py').decode()
        assert all(t in code for t in ({'sft':['SFTTrainer','SFTConfig'],'dpo':['DPOTrainer','DPOConfig'],'kto':['KTOTrainer','KTOConfig'],'rl':['GRPOTrainer','GRPOConfig']}[typ]))
        if typ=='sft':
            assert 'MAX_LENGTH = 256' in code and 'max_length=MAX_LENGTH, packing=False' in code and 'packing=True' not in code
    if fmt=='trl':
        assert any(w['code']=='TRL_LOSS_MASKS_NOT_APPLIED' for w in warnings), (fmt,typ,warnings)
    records.append({'format':fmt,'type':typ,'files':files,'keys':sorted(row),'losses': (warnings if fmt not in {'json','jsonl'} else [])})
    if fmt=='trl':
        d=OUT/f'trl-{typ}'; d.mkdir(exist_ok=True)
        (d/'data').mkdir(exist_ok=True)
        src=OUT/f'trl-{typ}.zip'
        # recreate and extract the exact production bundle to the generated script's relative layout
        with zipfile.ZipFile(src,'w',zipfile.ZIP_DEFLATED) as z:
            write_bundle([BASE],fmt,typ,OPTIONS,PROJECT,OUT/'temp.zip')
        with zipfile.ZipFile(OUT/'temp.zip') as z: z.extractall(d)
        (OUT/'temp.zip').unlink()
(OUT/'matrix.json').write_text(json.dumps(records,indent=2),encoding='utf-8')
print(f'PASS structural pairs={len(records)}; TRL datasets prepared=4')
