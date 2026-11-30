import { type InputRequired, type RouteInput, type RouteResponse, type RouteSpec, type Routes } from '@ghostbee/shared';
import { type CallOptions } from './core';

export type RouteFn<R extends RouteSpec> =
  InputRequired<R> extends true
    ? (input: RouteInput<R>, options?: CallOptions) => Promise<RouteResponse<R>>
    : (input?: RouteInput<R>, options?: CallOptions) => Promise<RouteResponse<R>>;

/** Mirrors a route tree as a tree of typed async functions. */
export type ClientTree<T> = {
  [K in keyof T]: T[K] extends RouteSpec ? RouteFn<T[K]> : ClientTree<T[K]>;
};

export type ApiClient = ClientTree<Routes> & {
  /** Low-level call for any route definition (also ones outside the registry). */
  request<R extends RouteSpec>(
    route: R,
    input?: RouteInput<R>,
    options?: CallOptions,
  ): Promise<RouteResponse<R>>;
};
