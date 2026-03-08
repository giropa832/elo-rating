/** Medal level for ELO K-factor calculation */
export type MedalLevel = "gran_prestige_gold" | "gold_especial" | "gold" | "silver" | "bronze";
/** Minimal competition result needed by the ELO engine */
export interface EloCompetitionResult {
    competition: string;
    season: string;
    score?: number;
    scoreMax?: number;
    award?: string;
    scoreType: "numeric" | "award";
}
/** Minimal entity (EVOO) needed by the ELO engine */
export interface EloEntity {
    id: string;
    results: EloCompetitionResult[];
}
/** Minimal competition authority needed by the ELO engine */
export interface EloAuthority {
    competitionId: string;
    season: string;
    acScore: number;
    goldRate: number;
}
/** Record of a single ELO match or decay event */
export interface EloMatchRecord {
    competitionId: string;
    season: string;
    ratingBefore: number;
    ratingAfter: number;
    opponentRating: number;
    kFactor: number;
    delta: number;
    /** true for season decay events (regression to mean between seasons) */
    isDecayEvent?: boolean;
}
/** Final ELO result for an entity */
export interface EloResult {
    rating: number;
    provisional: boolean;
    matchCount: number;
    history: EloMatchRecord[];
}
/**
 * Callback to resolve a competition result into a medal level.
 * Returns { medalLevel } if the result qualifies, or null to skip.
 * Injected by the consumer to decouple from specific scoring logic.
 */
export type ResolveMedalFn = (result: EloCompetitionResult, distribution?: number[]) => {
    medalLevel: MedalLevel;
} | null;
//# sourceMappingURL=types.d.ts.map