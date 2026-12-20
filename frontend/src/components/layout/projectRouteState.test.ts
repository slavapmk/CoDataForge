import { describe, expect, it } from 'vitest';
import { projectResourceForRoute } from './projectRouteState';

describe('project route resource isolation', () => {
  const previousProject = { id: 'project-a', project: { name: 'Alpha' }, role: 'owner' };

  it('hides the prior project while the next project is loading', () => {
    expect(projectResourceForRoute('project-b', previousProject)).toBeUndefined();
  });

  it('keeps a result when it belongs to the current route', () => {
    expect(projectResourceForRoute('project-a', previousProject)).toBe(previousProject);
  });

  it('does not show a previous not-found result for a new project', () => {
    expect(projectResourceForRoute('project-b', { id: 'project-a', notFound: true })).toBeUndefined();
  });

  it('ignores a delayed A response after the route has moved to B', () => {
    const delayedA = { id: 'project-a', project: { name: 'Alpha' }, role: 'owner' };
    const currentB = { id: 'project-b', project: { name: 'Beta' }, role: 'reader' };
    expect(projectResourceForRoute('project-b', delayedA)).toBeUndefined();
    expect(projectResourceForRoute('project-b', currentB)).toMatchObject({
      project: { name: 'Beta' }, role: 'reader',
    });
    expect(projectResourceForRoute('project-b', { id: 'project-a', notFound: true })).toBeUndefined();
  });
});
