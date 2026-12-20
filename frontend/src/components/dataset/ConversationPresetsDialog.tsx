import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/Dialog';
import { Input, Label, Textarea } from '@/components/ui/Input';
import { projectsApi, type AuthoringPresets, type ProjectSummary } from '@/lib/api';
import { usePreferredLocale } from '@/lib/locale';
import type { Message } from '@/engine/types';

const empty: AuthoringPresets = { system_prompts: [], tool_sets: [] };
const id = () => crypto.randomUUID();
type Props = { open: boolean; onOpenChange: (open: boolean) => void; project: ProjectSummary; canManage: boolean; mode: 'create' | 'settings'; onCreated: (data: { messages: Message[]; tools: AuthoringPresets['tool_sets'][number]['tools'] }) => void; onSaved: (project: ProjectSummary) => void };

export function buildConversationPresetSnapshot(presets: AuthoringPresets, promptId: string, setIds: string[], choices: Record<string, string>) {
  const prompt = presets.system_prompts.find((item) => item.id === promptId);
  const selectedTools = presets.tool_sets.filter((item) => setIds.includes(item.id)).flatMap((item) => item.tools);
  const conflicts = [...new Set(selectedTools.map((tool) => tool.name).filter((name, index, all) => all.indexOf(name) !== index))];
  if (conflicts.some((name) => !choices[name])) throw new Error('tool_definition_choice_required');
  const tools = new Map<string, (typeof selectedTools)[number]>();
  for (const tool of selectedTools) if (!tools.has(tool.name) || choices[tool.name] === JSON.stringify(tool)) tools.set(tool.name, structuredClone(tool));
  const messages: Message[] = [{ role: 'user', content: '' }];
  if (prompt?.content.trim()) messages.unshift({ role: 'system', content: prompt.content });
  return { messages, tools: [...tools.values()] };
}

export function ConversationPresetsDialog({ open, onOpenChange, project, canManage, mode, onCreated, onSaved }: Props) {
  const ru = usePreferredLocale() === 'ru';
  const p = project.authoring_presets ?? empty;
  const [prompts, setPrompts] = useState(p.system_prompts);
  const [sets, setSets] = useState(p.tool_sets);
  const [defaultPrompt, setDefaultPrompt] = useState(p.default_system_prompt_id ?? '');
  const [defaultSet, setDefaultSet] = useState(p.default_tool_set_id ?? '');
  const [promptName, setPromptName] = useState('');
  const [promptContent, setPromptContent] = useState('');
  const promptNameInput = useRef<HTMLInputElement | null>(null);
  const [setName, setSetName] = useState('');
  const [setJson, setSetJson] = useState('[\n  {\n    "name": "lookup",\n    "description": "Look up a value",\n    "parameters": { "type": "object", "properties": {} }\n  }\n]');
  const [editingSetId, setEditingSetId] = useState<string | null>(null);
  const [selectedPrompt, setSelectedPrompt] = useState(p.default_system_prompt_id ?? '');
  const [selectedSets, setSelectedSets] = useState<string[]>(p.default_tool_set_id ? [p.default_tool_set_id] : []);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    const current = project.authoring_presets ?? empty;
    setPrompts(structuredClone(current.system_prompts ?? [])); setSets(structuredClone(current.tool_sets ?? []));
    setDefaultPrompt(current.default_system_prompt_id ?? ''); setDefaultSet(current.default_tool_set_id ?? '');
    setSelectedPrompt(current.default_system_prompt_id ?? ''); setSelectedSets(current.default_tool_set_id ? [current.default_tool_set_id] : []);
    setChoices({}); setError(''); setEditingSetId(null);
  }, [open, project.id, project.version]);
  const allTools = useMemo(() => sets.filter((s) => mode === 'create' && selectedSets.includes(s.id)).flatMap((s) => s.tools), [sets, selectedSets, mode]);
  const conflicts = useMemo(() => [...new Set(allTools.map((tool) => tool.name).filter((name, index, all) => all.indexOf(name) !== index))], [allTools]);

  async function save() {
    if (busy) return;
    if (!canManage) { setError(ru ? 'Изменять пресеты может только владелец или совладелец проекта.' : 'Only a project owner or co-owner can change presets.'); return; }
    const presets = { system_prompts: prompts, tool_sets: sets, default_system_prompt_id: defaultPrompt || null, default_tool_set_id: defaultSet || null };
    setBusy(true); setError('');
    try { const saved = await projectsApi.update(project.id, { authoring_presets: presets }, project.version); onSaved(saved); onOpenChange(false); }
    catch { setError(ru ? 'Не удалось сохранить настройки проекта. Обновите их и повторите.' : 'Could not save project settings. Reload and try again.'); }
    finally { setBusy(false); }
  }

  function createConversation() {
    try { onCreated(buildConversationPresetSnapshot({ system_prompts: prompts, tool_sets: sets }, selectedPrompt, selectedSets, choices)); }
    catch { setError(ru ? 'Для каждого совпадающего имени инструмента выберите определение.' : 'Choose a definition for each tool with a duplicate name.'); return; }
    onOpenChange(false);
  }

  function addPrompt() {
    if (!promptName.trim()) return;
    setPrompts((items) => [...items, { id: id(), name: promptName.trim(), content: promptContent }]);
    setPromptName(''); setPromptContent('');
    promptNameInput.current?.focus();
  }
  function addToolSet() {
    if (!setName.trim()) return;
    try {
      const tools: unknown = JSON.parse(setJson);
      if (!Array.isArray(tools) || tools.some((tool) => !tool || typeof tool.name !== 'string' || !tool.name.trim() || !tool.parameters || typeof tool.parameters !== 'object' || Array.isArray(tool.parameters))) throw new Error();
      setSets((items) => editingSetId ? items.map((item) => item.id === editingSetId ? { ...item, name: setName.trim(), tools } : item) : [...items, { id: id(), name: setName.trim(), tools }]); setSetName(''); setEditingSetId(null);
    } catch { setError(ru ? 'Набор должен быть JSON-массивом инструментов с name и parameters.' : 'Tool set must be a JSON array of tools with name and parameters.'); }
  }

  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent wide={mode === 'settings'} title={mode === 'create' ? (ru ? 'Новый диалог' : 'New conversation') : (ru ? 'Шаблоны и инструменты проекта' : 'Project prompts and tools')} description={mode === 'create' ? (ru ? 'Выберите системный шаблон и наборы инструментов для копирования в новый диалог.' : 'Choose a system prompt and tool sets to copy into the new conversation.') : (ru ? 'Изменения применяются только к будущим диалогам.' : 'Changes apply to future conversations only.')}>
    {mode === 'create' ? <div className="space-y-4"><div><Label>{ru ? 'Системный шаблон' : 'System prompt'}</Label><select className="mt-1 h-9 w-full rounded border border-hairline bg-surface px-2" value={selectedPrompt} onChange={(e) => setSelectedPrompt(e.target.value)}><option value="">{ru ? 'Без шаблона' : 'No template'}</option>{prompts.map((item) => <option key={item.id} value={item.id}>{item.name}{item.id === defaultPrompt ? (ru ? ' (по умолчанию)' : ' (default)') : ''}</option>)}</select></div>
      <fieldset className="space-y-2"><legend className="text-sm font-medium">{ru ? 'Наборы инструментов' : 'Tool sets'}</legend>{sets.length ? sets.map((item) => <label key={item.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedSets.includes(item.id)} disabled={item.id === defaultSet} onChange={(e) => setSelectedSets((current) => e.target.checked ? [...current, item.id] : current.filter((value) => value !== item.id))} />{item.name}{item.id === defaultSet ? (ru ? ' (стандартный)' : ' (standard)') : ''}</label>) : <p className="text-sm text-ink-dim">{ru ? 'Наборов пока нет.' : 'No tool sets yet.'}</p>}</fieldset>
      {conflicts.map((name) => <fieldset key={name} className="rounded border border-hairline p-2"><legend className="text-xs font-semibold">{ru ? `Выберите определение для ${name}` : `Choose definition for ${name}`}</legend>{allTools.filter((tool) => tool.name === name).map((tool, i) => <label key={`${i}-${tool.description}`} className="flex gap-2 py-1 text-xs"><input type="radio" name={`tool-${name}`} checked={choices[name] === JSON.stringify(tool)} onChange={() => setChoices((current) => ({ ...current, [name]: JSON.stringify(tool) }))} />{tool.description || JSON.stringify(tool.parameters)}</label>)}</fieldset>)}</div> : <div className="max-h-[65vh] space-y-5 overflow-auto pr-1">
      {!canManage && <p className="text-sm text-ink-dim">{ru ? 'Доступен только просмотр. Для изменений нужны права владельца или совладельца.' : 'Read only. Owner or co-owner access is required to edit.'}</p>}
      <section className="space-y-2"><h3 className="text-sm font-semibold">{ru ? 'Системные шаблоны' : 'System prompt templates'}</h3>{prompts.map((item) => <div key={item.id} className="rounded border border-hairline p-2"><div className="flex gap-2"><Input aria-label={ru ? 'Название шаблона' : 'Template name'} value={item.name} disabled={!canManage} onChange={(e) => setPrompts((rows) => rows.map((row) => row.id === item.id ? { ...row, name: e.target.value } : row))} /><Button size="xs" variant="ghost" disabled={!canManage} onClick={() => { setPrompts((rows) => rows.filter((row) => row.id !== item.id)); if (defaultPrompt === item.id) setDefaultPrompt(''); }}>{ru ? 'Удалить' : 'Delete'}</Button></div><Textarea className="mt-2" value={item.content} disabled={!canManage} aria-label={item.name} onChange={(e) => setPrompts((rows) => rows.map((row) => row.id === item.id ? { ...row, content: e.target.value } : row))} /></div>)}<div className="grid gap-2"><div><Label htmlFor="new-system-prompt-name">{ru ? 'Название нового шаблона' : 'New template name'}</Label><Input ref={promptNameInput} id="new-system-prompt-name" value={promptName} disabled={!canManage} onChange={(e) => setPromptName(e.target.value)} /></div><div><Label htmlFor="new-system-prompt-content">{ru ? 'Текст системного шаблона' : 'System prompt text'}</Label><Textarea id="new-system-prompt-content" value={promptContent} disabled={!canManage} onChange={(e) => setPromptContent(e.target.value)} /></div><Button size="xs" variant="outline" disabled={!canManage || !promptName.trim()} onClick={addPrompt}>{ru ? 'Добавить шаблон' : 'Add template'}</Button></div><Label className="block">{ru ? 'Шаблон по умолчанию' : 'Default template'}<select className="mt-1 h-9 w-full rounded border border-hairline bg-surface px-2" disabled={!canManage} value={defaultPrompt} onChange={(e) => setDefaultPrompt(e.target.value)}><option value="">{ru ? 'Не задан' : 'None'}</option>{prompts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Label></section>
      <section className="space-y-2"><h3 className="text-sm font-semibold">{ru ? 'Наборы инструментов' : 'Tool sets'}</h3>{sets.map((item) => <div key={item.id} className="flex items-center justify-between gap-2 rounded border border-hairline p-2 text-sm"><span>{item.name} <span className="text-ink-dim">({item.tools.length})</span></span><div className="flex gap-1"><Button size="xs" variant="ghost" disabled={!canManage} onClick={() => { setEditingSetId(item.id); setSetName(item.name); setSetJson(JSON.stringify(item.tools, null, 2)); }}>{ru ? 'Изменить' : 'Edit'}</Button><Button size="xs" variant="ghost" disabled={!canManage} onClick={() => { setSets((rows) => rows.filter((row) => row.id !== item.id)); if (defaultSet === item.id) setDefaultSet(''); }}>{ru ? 'Удалить' : 'Delete'}</Button></div></div>)}<Input value={setName} disabled={!canManage} onChange={(e) => setSetName(e.target.value)} placeholder={ru ? 'Название набора' : 'Tool set name'} /><Textarea className="min-h-32 font-mono text-xs" value={setJson} disabled={!canManage} onChange={(e) => setSetJson(e.target.value)} aria-label={ru ? 'Инструменты JSON' : 'Tools JSON'} /><Button size="xs" variant="outline" disabled={!canManage || !setName.trim()} onClick={addToolSet}>{editingSetId ? (ru ? 'Сохранить набор' : 'Save tool set') : (ru ? 'Добавить набор' : 'Add tool set')}</Button><Label className="block">{ru ? 'Стандартный набор' : 'Standard tool set'}<select className="mt-1 h-9 w-full rounded border border-hairline bg-surface px-2" disabled={!canManage} value={defaultSet} onChange={(e) => setDefaultSet(e.target.value)}><option value="">{ru ? 'Нет' : 'None'}</option>{sets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Label></section>
    </div>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <DialogFooter>{mode === 'create' ? <><Button variant="ghost" onClick={() => onOpenChange(false)}>{ru ? 'Отмена' : 'Cancel'}</Button><Button variant="solid" onClick={createConversation}>{ru ? 'Создать диалог' : 'Create conversation'}</Button></> : <><Button variant="ghost" onClick={() => onOpenChange(false)}>{ru ? 'Закрыть' : 'Close'}</Button>{canManage && <Button variant="solid" onClick={() => void save()} disabled={busy}>{busy ? (ru ? 'Сохранение…' : 'Saving…') : (ru ? 'Сохранить' : 'Save')}</Button>}</>}</DialogFooter>
  </DialogContent></Dialog>;
}
