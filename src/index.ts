// Types
export type {
  MedalLevel,
  EloCompetitionResult,
  EloEntity,
  EloAuthority,
  EloMatchRecord,
  EloResult,
  ResolveMedalFn,
} from "./types.js";

// ELO engine
export {
  // Constants
  ELO_INITIAL_RATING,
  ELO_CALIBRATION_MATCHES,
  ELO_DECAY_RETENTION,
  ELO_MAX_INACTIVE_SEASONS,
  SELECTIVITY_ANCHORS,
  // Season helpers
  parseSeasonYear,
  applySeasonDecay,
  // Core functions
  calculateVirtualOpponentRating,
  calculateExpected,
  getMedalMultiplier,
  calculateKFactor,
  applyEloUpdate,
  // Main algorithm
  calculateAllEloRatings,
} from "./elo.js";
