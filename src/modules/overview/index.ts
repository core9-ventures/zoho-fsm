/** Public API of the module dashboards. */
export { DASH_KEYS, dashOf, type OverviewContext } from "./overview.service";
export * from "./overview.types";
export { clientCards, homeOf, ndHomeOf, weekNote, type ClientCardView, type Fact, type HomeView, type Job, type TowerCard } from "./home";
export { todoOf, todosFrom, workPages, type Todo } from "./todo";
export { viewerOf } from "./viewer";
