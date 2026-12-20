export interface ProjectRouteResource<TProject, TRole> {
  id: string;
  project?: TProject;
  role?: TRole;
  notFound?: boolean;
}

/** A request result is visible only while its project id matches the route. */
export function projectResourceForRoute<TProject, TRole>(
  routeProjectId: string | undefined,
  resource: ProjectRouteResource<TProject, TRole> | undefined,
): ProjectRouteResource<TProject, TRole> | undefined {
  return resource?.id === routeProjectId ? resource : undefined;
}
