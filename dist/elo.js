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
// ---- Constants ----
/** Initial ELO rating for all entities */
export const ELO_INITIAL_RATING = 800;
/** Number of matches before rating is no longer provisional */
export const ELO_CALIBRATION_MATCHES = 3;
/**
 * Season decay retention factor (0-1).
 * Each inactive season, rating regresses toward ELO_INITIAL_RATING:
 * newRating = rating x RETENTION + INITIAL x (1 - RETENTION)
 *
 * With 0.50, an oil loses 50% of its advantage each inactive season.
 */
export const ELO_DECAY_RETENTION = 0.50;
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
export const ELO_MAX_INACTIVE_SEASONS = 4;
/**
 * Selectivity anchors: goldRate -> virtual opponent rating.
 * Lower goldRate (more selective) = stronger opponent.
 * Interpolated linearly between anchor points.
 */
export const SELECTIVITY_ANCHORS = [
    { goldRate: 0.04, rating: 1800 },
    { goldRate: 0.15, rating: 1600 },
    { goldRate: 0.30, rating: 1400 },
    { goldRate: 0.50, rating: 1200 },
    { goldRate: 0.70, rating: 1050 },
];
/**
 * Medal multipliers for K-factor.
 * Higher medal = more ELO movement.
 */
const MEDAL_K_MULTIPLIER = {
    gran_prestige_gold: 4,
    gold_especial: 4,
    gold: 4,
    silver: 2.5,
    bronze: 1.5,
};
// ---- Season decay helpers ----
/**
 * Extracts the starting year from season format "YYYY/YYYY".
 * Example: "2023/2024" -> 2023
 */
export function parseSeasonYear(season) {
    return parseInt(season.split("/")[0], 10);
}
/**
 * Applies season decay: regression toward ELO_INITIAL_RATING.
 * Rating moves 50% closer to 800 each inactive season.
 */
export function applySeasonDecay(currentRating) {
    return Math.round(currentRating * ELO_DECAY_RETENTION +
        ELO_INITIAL_RATING * (1 - ELO_DECAY_RETENTION));
}
// ---- Core functions ----
/**
 * Calculates the virtual opponent rating from a competition's gold rate.
 * Uses piecewise linear interpolation between selectivity anchors.
 *
 * More selective competitions (lower goldRate) -> higher opponent rating.
 */
export function calculateVirtualOpponentRating(goldRate) {
    const anchors = SELECTIVITY_ANCHORS;
    // Clamp at boundaries
    if (goldRate <= anchors[0].goldRate)
        return anchors[0].rating;
    if (goldRate >= anchors[anchors.length - 1].goldRate)
        return anchors[anchors.length - 1].rating;
    // Find segment and interpolate
    for (let i = 0; i < anchors.length - 1; i++) {
        const lo = anchors[i];
        const hi = anchors[i + 1];
        if (goldRate >= lo.goldRate && goldRate <= hi.goldRate) {
            const t = (goldRate - lo.goldRate) / (hi.goldRate - lo.goldRate);
            return Math.round(lo.rating + t * (hi.rating - lo.rating));
        }
    }
    return anchors[anchors.length - 1].rating;
}
/**
 * ELO expected score: probability of winning given both ratings.
 */
export function calculateExpected(entityRating, opponentRating) {
    return 1 / (1 + Math.pow(10, (opponentRating - entityRating) / 400));
}
/**
 * Returns the K-factor multiplier for a given medal level.
 */
export function getMedalMultiplier(medalLevel) {
    return MEDAL_K_MULTIPLIER[medalLevel];
}
/**
 * Calculates the K-factor for a match.
 * K = floor(acScore / 10) x medalMultiplier x calibrationMultiplier
 *
 * - acScore/10: competition quality (9 for Mario Solinas AC=96, 6 for NY IOOC AC=65)
 * - medalMultiplier: gold=4, silver=2.5, bronze=1.5
 * - calibrationMultiplier: 2x for first 3 matches (faster convergence)
 */
export function calculateKFactor(acScore, medalLevel, matchCount) {
    const base = Math.floor(acScore / 10);
    const medalMult = getMedalMultiplier(medalLevel);
    const calibrationMult = matchCount < ELO_CALIBRATION_MATCHES ? 2 : 1;
    return base * medalMult * calibrationMult;
}
/**
 * Applies a single ELO update.
 * Since we only have winners in the database, result is always 1 (win).
 * Returns the new rating (rounded to integer).
 */
export function applyEloUpdate(currentRating, opponentRating, kFactor) {
    const expected = calculateExpected(currentRating, opponentRating);
    return Math.round(currentRating + kFactor * (1 - expected));
}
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
export function calculateAllEloRatings(entities, authorities, distributions, resolveMedal, currentSeason) {
    // Build lookup maps
    const authExactMap = new Map(authorities.map((a) => [`${a.competitionId}:${a.season}`, a]));
    const authFallbackMap = new Map();
    for (const a of authorities) {
        const existing = authFallbackMap.get(a.competitionId);
        if (!existing || a.season > existing.season) {
            authFallbackMap.set(a.competitionId, a);
        }
    }
    // Fallback distribution map
    const distFallbackMap = new Map();
    const distFallbackSeasons = new Map();
    for (const [key, dist] of distributions) {
        const [compId, season] = key.split(":");
        const existingSeason = distFallbackSeasons.get(compId) ?? "";
        if (season > existingSeason) {
            distFallbackMap.set(compId, dist);
            distFallbackSeasons.set(compId, season);
        }
    }
    // Step 1: Flatten all results with resolved medal levels
    const flatResults = [];
    for (const entity of entities) {
        for (const result of entity.results) {
            const authKey = `${result.competition}:${result.season}`;
            const auth = authExactMap.get(authKey) ?? authFallbackMap.get(result.competition);
            if (!auth)
                continue;
            // Get distribution for numeric competitions
            const distKey = `${result.competition}:${result.season}`;
            const distribution = distributions.get(distKey) ?? distFallbackMap.get(result.competition);
            // Resolve medal level using injected callback
            const resolved = resolveMedal(result, distribution);
            if (!resolved)
                continue;
            flatResults.push({
                entityId: entity.id,
                result,
                acScore: auth.acScore,
                goldRate: auth.goldRate,
                medalLevel: resolved.medalLevel,
            });
        }
    }
    // Step 2: Sort chronologically by season, then by competition ID for stability
    flatResults.sort((a, b) => {
        const seasonCmp = a.result.season.localeCompare(b.result.season);
        if (seasonCmp !== 0)
            return seasonCmp;
        return a.result.competition.localeCompare(b.result.competition);
    });
    // Step 3: Initialize all entities and process results
    const eloMap = new Map();
    // Initialize all entities (even those without results)
    for (const entity of entities) {
        eloMap.set(entity.id, {
            rating: ELO_INITIAL_RATING,
            provisional: true,
            matchCount: 0,
            history: [],
        });
    }
    // Step 4: Process each result (with season decay between seasons)
    const lastSeasonMap = new Map();
    for (const flat of flatResults) {
        const elo = eloMap.get(flat.entityId);
        const prevSeason = lastSeasonMap.get(flat.entityId);
        // Apply season decay if this entity is entering a new season
        if (prevSeason && flat.result.season !== prevSeason) {
            const prevYear = parseSeasonYear(prevSeason);
            const currYear = parseSeasonYear(flat.result.season);
            const gap = currYear - prevYear;
            // Cap decay events: after ELO_MAX_INACTIVE_SEASONS, hard reset to initial
            const decaySteps = Math.min(gap, ELO_MAX_INACTIVE_SEASONS);
            for (let i = 1; i <= decaySteps; i++) {
                const ratingBefore = elo.rating;
                if (i === ELO_MAX_INACTIVE_SEASONS) {
                    // Hard reset on the 4th inactive season
                    elo.rating = ELO_INITIAL_RATING;
                }
                else {
                    elo.rating = applySeasonDecay(ratingBefore);
                }
                const decaySeason = `${prevYear + i}/${prevYear + i + 1}`;
                elo.history.push({
                    competitionId: "",
                    season: decaySeason,
                    ratingBefore,
                    ratingAfter: elo.rating,
                    opponentRating: ELO_INITIAL_RATING,
                    kFactor: 0,
                    delta: elo.rating - ratingBefore,
                    isDecayEvent: true,
                });
            }
        }
        lastSeasonMap.set(flat.entityId, flat.result.season);
        // Process the competition result
        const opponentRating = calculateVirtualOpponentRating(flat.goldRate);
        const kFactor = calculateKFactor(flat.acScore, flat.medalLevel, elo.matchCount);
        const ratingBefore = elo.rating;
        const ratingAfter = applyEloUpdate(ratingBefore, opponentRating, kFactor);
        elo.rating = ratingAfter;
        elo.matchCount += 1;
        elo.provisional = elo.matchCount < ELO_CALIBRATION_MATCHES;
        elo.history.push({
            competitionId: flat.result.competition,
            season: flat.result.season,
            ratingBefore,
            ratingAfter,
            opponentRating,
            kFactor,
            delta: ratingAfter - ratingBefore,
        });
    }
    // Step 5: Trailing decay — apply decay to entities whose last result
    // is before the current season (they haven't competed recently)
    if (currentSeason) {
        const currentYear = parseSeasonYear(currentSeason);
        for (const [entityId, elo] of eloMap) {
            const lastSeason = lastSeasonMap.get(entityId);
            if (!lastSeason)
                continue; // never competed, stays at initial
            const lastYear = parseSeasonYear(lastSeason);
            if (lastYear >= currentYear)
                continue; // already up to date
            const gap = currentYear - lastYear;
            const decaySteps = Math.min(gap, ELO_MAX_INACTIVE_SEASONS);
            for (let i = 1; i <= decaySteps; i++) {
                const ratingBefore = elo.rating;
                if (i === ELO_MAX_INACTIVE_SEASONS) {
                    elo.rating = ELO_INITIAL_RATING;
                }
                else {
                    elo.rating = applySeasonDecay(ratingBefore);
                }
                const decaySeason = `${lastYear + i}/${lastYear + i + 1}`;
                elo.history.push({
                    competitionId: "",
                    season: decaySeason,
                    ratingBefore,
                    ratingAfter: elo.rating,
                    opponentRating: ELO_INITIAL_RATING,
                    kFactor: 0,
                    delta: elo.rating - ratingBefore,
                    isDecayEvent: true,
                });
            }
        }
    }
    return eloMap;
}
//# sourceMappingURL=elo.js.map