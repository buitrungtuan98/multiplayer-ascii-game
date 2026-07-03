// game-configs is the canonical registry package (STANDARDS §10.3): the aggregated
// per-game ManifestRegistry (./registry) and the canonical port/path Topology
// (./topology). The legacy GlobalGameRegistry (an inert copy of balance values no
// engine could read — F-33) was retired at the Phase-1 cutover.

export * from "./registry";
export * from "./topology";
