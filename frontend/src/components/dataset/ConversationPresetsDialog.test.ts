import { describe, expect, it } from 'vitest';
import { buildConversationPresetSnapshot } from './ConversationPresetsDialog';
import type { AuthoringPresets } from '@/lib/api';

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
});
