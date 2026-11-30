/**
 * The GhostBee API contract: the Ghost routes (`/v1/ghost/*`) with their zod schemas, the error
 * envelope and the route helpers. Public subset of the Roambee API contract.
 */
import { ghostRoutes } from './ghost-routes';

export { ERROR_STATUS, ErrorCode } from './common';
export { ghostRoutes } from './ghost-routes';
export { type InputRequired, type RouteInput, type RouteResponse, type RouteSpec } from './route';

/** The route registry of the GhostBee clients. */
export const routes = { ghost: ghostRoutes } as const;
export type Routes = typeof routes;
