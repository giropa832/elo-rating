/**
 * ELO Rating System for EVOOs
 *
 * Measures brand consistency across competitions over time.
 * Each competition result acts as a "match" against a virtual opponent
 * whose strength is derived from the competition's selectivity (gold rate).
 *
 * Key design:
 * - Virtual opponent rating: based on goldRate (how selective the competition is)
 * - K-factor: based on acScore (competition quality) x medal level
 * - All competitions count equally (no international/NE separation)
 * - Initial rating: 800
 * - Calibration: K doubles for first 3 results
 * - Season decay: 50% regression toward initial rating per inactive season
 * - Hard reset: after 4+ seasons without competing, rating returns to initial
 */
import type { MedalLevel, EloEntity, EloAuthority, EloResult, ResolveMedalFn } from "./types.js";
/** Initial ELO rating for all entities */
export declare const ELO_INITIAL_RATING = 800;
/** Number of matches before rating is no longer provisional */
export declare const ELO_CALIBRATION_MATCHES = 3;
/**
 * Season decay retention factor (0-1).
 * Each inactive season, rating regresses toward ELO_INITIAL_RATING:
 * newRating = rating x RETENTION + INITIAL x (1 - RETENTION)
 *
 * With 0.50, an oil loses 50% of its advantage each inactive season.
 */
export declare const ELO_DECAY_RETENTION = 0.5;
/**
 * Maximum inactive seasons before hard reset.
 * After this many consecutive seasons without competing,
 * rating resets to ELO_INITIAL_RATING (800).
 *
 * Combined with RETENTION=0.50, the progression is:
 *   Season 1: keep 50% of advantage
 *   Season 2: keep 25%
 *   Season 3: keep 12.5%
 *   Season 4: hard reset to 800 (0%)
 */
export declare const ELO_MAX_INACTIVE_SEASONS = 4;
/**
 * Selectivity anchors: goldRate -> virtual opponent rating.
 * Lower goldRate (more selective) = stronger opponent.
 * Interpolated linearly between anchor points.
 */
export declare const SELECTIVITY_ANCHORS: readonly {
    goldRate: number;
    rating: number;
}[];
/**
 * Extracts the starting year from season format "YYYY/YYYY".
 * Example: "2023/2024" -> 2023
 */
export declare function parseSeasonYear(season: string): number;
/**
 * Applies season decay: regression toward ELO_INITIAL_RATING.
 * Rating moves 50% closer to 800 each inactive season.
 */
export declare function applySeasonDecay(currentRating: number): number;
/**
 * Calculates the virtual opponent rating from a competition's gold rate.
 * Uses piecewise linear interpolation between selectivity anchors.
 *
 * More selective competitions (lower goldRate) -> higher opponent rating.
 */
export declare function calculateVirtualOpponentRating(goldRate: number): number;
/**
 * ELO expected score: probability of winning given both ratings.
 */
export declare function calculateExpected(entityRating: number, opponentRating: number): number;
/**
 * Returns the K-factor multiplier for a given medal level.
 */
export declare function getMedalMultiplier(medalLevel: MedalLevel): number;
/**
 * Calculates the K-factor for a match.
 * K = floor(acScore / 10) x medalMultiplier x calibrationMultiplier
 *
 * - acScore/10: competition quality (9 for Mario Solinas AC=96, 6 for NY IOOC AC=65)
 * - medalMultiplier: gold=4, silver=2.5, bronze=1.5
 * - calibrationMultiplier: 2x for first 3 matches (faster convergence)
 */
export declare function calculateKFactor(acScore: number, medalLevel: MedalLevel, matchCount: number): number;
/**
 * Applies a single ELO update.
 * Since we only have winners in the database, result is always 1 (win).
 * Returns the new rating (rounded to integer).
 */
export declare function applyEloUpdate(currentRating: number, opponentRating: number, kFactor: number): number;
/**
 * Calculates ELO ratings for all entities based on their competition results.
 *
 * Algorithm:
 * 1. Flatten all results across all entities with resolved medal levels
 * 2. Sort chronologically by season
 * 3. Process each result as an ELO "match" against a virtual opponent,
 *    applying season decay (regression to mean) between seasons
 * 4. Return a map of entityId -> EloResult
 *
 * All competitions count (no international/NE separation).
 *
 * @param entities - Array of entities with competition results
 * @param authorities - Array of competition authority data (AC scores, gold rates)
 * @param distributions - Map of "competitionId:season" -> score distribution arrays
 * @param resolveMedal - Callback to resolve a result into a medal level (injected)
 * @param currentSeason - Optional current season for trailing decay
 */
export declare function calculateAllEloRatings(entities: EloEntity[], authorities: EloAuthority[], distributions: Map<string, number[]>, resolveMedal: ResolveMedalFn, currentSeason?: string): Map<string, EloResult>;
//# sourceMappingURL=elo.d.ts.map