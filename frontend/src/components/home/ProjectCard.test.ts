import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectSummary } from '@/lib/api';

vi.mock('@/components/ui/DropdownMenu', () => {
  const Wrapper = ({ children }: { children: ReactNode }) => createElement('div', null, children);
  return { DropdownMenu: Wrapper, DropdownMenuContent: Wrapper, DropdownMenuItem: Wrapper, DropdownMenuTrigger: Wrapper };
});
vi.mock('@/components/ui/Dialog', () => {
  const Hidden = () => null;
  return { Dialog: Hidden, DialogContent: Hidden, DialogFooter: Hidden };
});
vi.mock('@/lib/locale', () => ({ preferredLocale: () => 'en', usePreferredLocale: () => 'en', translate: (_locale: string, key: string) => key }));

import { ProjectCard } from './ProjectCard';

const project = { id: 'synthetic', name: 'Synthetic', description: '', dataset_type: 'sft', target_model_id: '', owner_id: 'owner', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', version: 1 };

describe('project card actions', () => {
  it.each([
    ['owner', true, true], ['co_owner', true, false], ['editor', false, false], ['reader', false, false],
  ] as const)('renders actions for %s', (role, rename, trash) => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(ProjectCard, { project: { ...project, my_role: role } as ProjectSummary, exampleCount: 0 })));
    expect(html.includes('projectsLoaded: Synthetic')).toBe(rename);
    expect(html.includes('> rename</div>')).toBe(rename);
    expect(html.includes('> moveToTrash</div>')).toBe(trash);
    expect(html).toContain(`role_${role}`);
  });
});
