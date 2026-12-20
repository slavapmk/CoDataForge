// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { buildConversationPresetSnapshot, ConversationPresetsDialog } from './ConversationPresetsDialog';
import { createExample, type ExportOptions } from '@/engine/types';
import { buildExportBundle } from '@/engine/exporters';
import type { AuthoringPresets, ProjectSummary } from '@/lib/api';

const tool = (name: string, description: string) => ({ name, description, parameters: { type: 'object', properties: { value: { type: 'string' } } } });

describe('buildConversationPresetSnapshot', () => {
  const presets: AuthoringPresets = {
    system_prompts: [{ id: 'p', name: 'Default', content: 'Use concise answers.' }, { id: 'blank', name: 'Blank', content: '  ' }],
    tool_sets: [{ id: 'base', name: 'Standard', tools: [tool('lookup', 'standard'), tool('clock', 'time')] }, { id: 'extra', name: 'Extra', tools: [tool('lookup', 'extended')] }],
    default_system_prompt_id: 'p', default_tool_set_id: 'base',
  };

  it('copies selected defaults and prompt into a fresh conversation snapshot', () => {
    const result = buildConversationPresetSnapshot(presets, presets.default_system_prompt_id!, [presets.default_tool_set_id!], {});
    expect(result.messages).toEqual([{ role: 'system', content: 'Use concise answers.' }, { role: 'user', content: '' }]);
    expect(result.tools).toEqual(presets.tool_sets[0].tools);
    result.tools[0].description = 'edited locally';
    result.messages[0].content = 'edited locally';
    expect(presets.tool_sets[0].tools[0].description).toBe('standard');
    expect(presets.system_prompts[0].content).toBe('Use concise answers.');
    presets.tool_sets[0].tools[0].description = 'changed project preset';
    presets.system_prompts[0].content = 'changed project prompt';
    expect(result.tools[0].description).toBe('edited locally');
    expect(result.messages[0].content).toBe('edited locally');
  });

  it('omits a blank system message when creating without a template', () => {
    expect(buildConversationPresetSnapshot(presets, 'blank', [], {}).messages).toEqual([{ role: 'user', content: '' }]);
    expect(buildConversationPresetSnapshot(presets, '', [], {}).messages).toEqual([{ role: 'user', content: '' }]);
  });

  it('requires an explicit definition when selected sets contain a duplicate tool name', () => {
    expect(() => buildConversationPresetSnapshot(presets, 'p', ['base', 'extra'], {})).toThrow('tool_definition_choice_required');
    const choice = JSON.stringify(presets.tool_sets[1].tools[0]);
    expect(buildConversationPresetSnapshot(presets, 'p', ['base', 'extra'], { lookup: choice }).tools.find((item) => item.name === 'lookup')?.description).toBe('extended');
  });

  it('exports copied definitions and a saved tool call/result pair with the same id as canonical JSONL', () => {
    const created = buildConversationPresetSnapshot(presets, 'p', ['base'], {});
    const callId = 'synthetic-call-42';
    const saved = createExample({
      projectId: 'synthetic-project', type: 'sft', tools: structuredClone(created.tools),
      messages: [
        ...created.messages,
        { role: 'assistant', content: '', toolCalls: [{ id: callId, name: 'lookup', arguments: '{"value":"sample"}' }] },
        { role: 'tool', content: '{"value":"result"}', name: 'lookup', toolCallId: callId },
        { role: 'assistant', content: 'The sample value is result.' },
      ],
    });
    const options: ExportOptions = { framework: 'jsonl', datasetType: 'sft', includeReasoning: false, stripPriorThinking: false, includeSystem: true, splitFiles: false, projectName: 'Synthetic' };
    const bundle = buildExportBundle([saved], options);
    const file = bundle.files.find((entry) => entry.path === 'data/train.jsonl');
    expect(file && typeof file.content).toBeTruthy();
    const row = JSON.parse(file?.content as string) as { tools: Array<{ function: { name: string } }>; messages: Array<{ tool_calls?: Array<{ id: string; function: { name: string } }>; tool_call_id?: string }> };
    expect(row.tools.map((definition) => definition.function.name)).toEqual(['lookup', 'clock']);
    expect(row.messages[2].tool_calls?.[0]).toMatchObject({ id: callId, function: { name: 'lookup' } });
    expect(row.messages[3].tool_call_id).toBe(callId);
  });

  it('associates visible labels with both new-template fields and returns focus to the name field after adding', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const host = document.createElement('div'); document.body.appendChild(host);
    const root: Root = createRoot(host);
    const project: ProjectSummary = { id: 'p', version: 1, name: 'Synthetic', description: '', dataset_type: 'sft', target_model_id: '', owner_id: 'owner', created_at: '', updated_at: '', my_role: 'owner', authoring_presets: { system_prompts: [], tool_sets: [] } };
    await act(async () => root.render(createElement(ConversationPresetsDialog, { open: true, onOpenChange: () => undefined, project, canManage: true, mode: 'settings', onCreated: () => undefined, onSaved: () => undefined })));
    const name = document.querySelector<HTMLInputElement>('#new-system-prompt-name')!;
    const text = document.querySelector<HTMLTextAreaElement>('#new-system-prompt-content')!;
    expect(document.querySelector(`label[for="${name.id}"]`)?.textContent).toMatch(/template name|название нового шаблона/i);
    expect(document.querySelector(`label[for="${text.id}"]`)?.textContent).toMatch(/system prompt text|текст системного шаблона/i);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => { setter?.call(name, 'Synthetic'); name.dispatchEvent(new Event('input', { bubbles: true })); });
    const add = [...document.querySelectorAll('button')].find((button) => /add template|добавить шаблон/i.test(button.textContent ?? ''))!;
    expect(add.tabIndex).toBe(0);
    await act(async () => add.click());
    expect(document.activeElement).toBe(name);
    await act(async () => root.unmount());
    document.querySelector('[data-radix-portal]')?.remove();
    host.remove();
  });
});
