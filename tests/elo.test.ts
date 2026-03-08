import { describe, it, expect } from "vitest";
import {
  calculateVirtualOpponentRating,
  calculateExpected,
  getMedalMultiplier,
  calculateKFactor,
  applyEloUpdate,
  calculateAllEloRatings,
  parseSeasonYear,
  applySeasonDecay,
  ELO_INITIAL_RATING,
  ELO_CALIBRATION_MATCHES,
  ELO_DECAY_RETENTION,
  ELO_MAX_INACTIVE_SEASONS,
  SELECTIVITY_ANCHORS,
} from "../src/index.js";
import type {
  EloEntity,
  EloAuthority,
  EloCompetitionResult,
  ResolveMedalFn,
  MedalLevel,
} from "../src/index.js";

// ---- Fixture helpers ----

function makeEntity(overrides?: Partial<EloEntity>): EloEntity {
  return {
    id: "test-entity-1",
    results: [],
    ...overrides,
  };
}

function makeAuthority(overrides?: Partial<EloAuthority>): EloAuthority {
  return {
    competitionId: "evooleum",
    season: "2024/2025",
    acScore: 71,
    goldRate: 0.30,
    ...overrides,
  };
}

/**
 * Simple resolveMedal mock that:
 * - For award-based: maps award string to MedalLevel directly
 * - For numeric-based: uses percentile from distribution, returns gold if >= p70
 * - Returns null for scores below p30
 */
const mockResolveMedal: ResolveMedalFn = (
  result: EloCompetitionResult,
  distribution?: number[]
): { medalLevel: MedalLevel } | null => {
  if (result.scoreType === "award") {
    const awardMap: Record<string, MedalLevel> = {
      best_of_show: "gran_prestige_gold",
      best_of_class: "gold_especial",
      gold: "gold",
      silver: "silver",
      bronze: "bronze",
      finalist: "bronze",
    };
    const medal = awardMap[result.award ?? ""];
    if (!medal) return null;
    return { medalLevel: medal };
  }

  // Numeric: use distribution to determine percentile
  if (result.score == null || !distribution || distribution.length === 0) return null;

  const sorted = [...distribution].sort((a, b) => a - b);
  const belowCount = sorted.filter((s) => s < result.score!).length;
  const percentile = belowCount / sorted.length;

  // Below p30 → skip
  if (percentile < 0.30) return null;

  // Map percentile to medal
  if (percentile >= 0.90) return { medalLevel: "gran_prestige_gold" };
  if (percentile >= 0.80) return { medalLevel: "gold_especial" };
  if (percentile >= 0.70) return { medalLevel: "gold" };
  if (percentile >= 0.50) return { medalLevel: "silver" };
  return { medalLevel: "bronze" };
};

// ---- calculateVirtualOpponentRating ----

describe("calculateVirtualOpponentRating", () => {
  it("returns max rating for goldRate at or below lowest anchor", () => {
    expect(calculateVirtualOpponentRating(0.04)).toBe(1800);
    expect(calculateVirtualOpponentRating(0.01)).toBe(1800);
    expect(calculateVirtualOpponentRating(0)).toBe(1800);
  });

  it("returns min rating for goldRate at or above highest anchor", () => {
    expect(calculateVirtualOpponentRating(0.70)).toBe(1050);
    expect(calculateVirtualOpponentRating(0.90)).toBe(1050);
    expect(calculateVirtualOpponentRating(1.0)).toBe(1050);
  });

  it("returns exact anchor values at anchor points", () => {
    expect(calculateVirtualOpponentRating(0.04)).toBe(1800);
    expect(calculateVirtualOpponentRating(0.15)).toBe(1600);
    expect(calculateVirtualOpponentRating(0.30)).toBe(1400);
    expect(calculateVirtualOpponentRating(0.50)).toBe(1200);
    expect(calculateVirtualOpponentRating(0.70)).toBe(1050);
  });

  it("interpolates linearly between anchors", () => {
    const mid = calculateVirtualOpponentRating(0.095);
    expect(mid).toBe(1700);
  });

  it("interpolates correctly for real competitions", () => {
    const leoneInt = calculateVirtualOpponentRating(0.06);
    expect(leoneInt).toBeGreaterThan(1700);
    expect(leoneInt).toBeLessThan(1800);

    const iberoleum = calculateVirtualOpponentRating(0.28);
    expect(iberoleum).toBeGreaterThan(1400);
    expect(iberoleum).toBeLessThan(1450);
  });
});

// ---- calculateExpected ----

describe("calculateExpected", () => {
  it("returns 0.5 for equal ratings", () => {
    expect(calculateExpected(1200, 1200)).toBeCloseTo(0.5, 5);
  });

  it("returns higher probability when entity is stronger", () => {
    const expected = calculateExpected(1600, 1200);
    expect(expected).toBeGreaterThan(0.9);
  });

  it("returns lower probability when entity is weaker", () => {
    const expected = calculateExpected(800, 1400);
    expect(expected).toBeLessThan(0.1);
  });

  it("is symmetric: E(a,b) + E(b,a) = 1", () => {
    const e1 = calculateExpected(1000, 1400);
    const e2 = calculateExpected(1400, 1000);
    expect(e1 + e2).toBeCloseTo(1.0, 5);
  });

  it("returns ~0.76 for 200-point advantage", () => {
    const expected = calculateExpected(1400, 1200);
    expect(expected).toBeCloseTo(0.76, 1);
  });
});

// ---- getMedalMultiplier ----

describe("getMedalMultiplier", () => {
  it("returns 4 for gold medals", () => {
    expect(getMedalMultiplier("gold")).toBe(4);
    expect(getMedalMultiplier("gran_prestige_gold")).toBe(4);
    expect(getMedalMultiplier("gold_especial")).toBe(4);
  });

  it("returns 2.5 for silver", () => {
    expect(getMedalMultiplier("silver")).toBe(2.5);
  });

  it("returns 1.5 for bronze", () => {
    expect(getMedalMultiplier("bronze")).toBe(1.5);
  });
});

// ---- calculateKFactor ----

describe("calculateKFactor", () => {
  it("calculates K = floor(acScore/10) x medalMult x calibMult", () => {
    expect(calculateKFactor(71, "gold", 0)).toBe(56);
  });

  it("doubles K during calibration (matchCount < 3)", () => {
    const kCalib = calculateKFactor(80, "gold", 0);
    const kNormal = calculateKFactor(80, "gold", 5);
    expect(kCalib).toBe(kNormal * 2);
  });

  it("calibration boundary: matchCount=2 is calibrated, matchCount=3 is not", () => {
    const k2 = calculateKFactor(80, "gold", 2);
    const k3 = calculateKFactor(80, "gold", 3);
    expect(k2).toBe(k3 * 2);
  });

  it("produces expected K for various medal levels", () => {
    expect(calculateKFactor(96, "gold", 5)).toBe(9 * 4);
    expect(calculateKFactor(96, "silver", 5)).toBe(9 * 2.5);
    expect(calculateKFactor(96, "bronze", 5)).toBe(9 * 1.5);
  });

  it("returns 0 for acScore < 10", () => {
    expect(calculateKFactor(5, "gold", 5)).toBe(0);
  });
});

// ---- applyEloUpdate ----

describe("applyEloUpdate", () => {
  it("increases rating when winning against stronger opponent", () => {
    const newRating = applyEloUpdate(800, 1400, 40);
    expect(newRating).toBeGreaterThan(800);
  });

  it("increases rating less when winning against weaker opponent", () => {
    const vsStrong = applyEloUpdate(800, 1400, 40);
    const vsWeak = applyEloUpdate(800, 600, 40);
    expect(vsStrong - 800).toBeGreaterThan(vsWeak - 800);
  });

  it("rounds to integer", () => {
    const result = applyEloUpdate(800, 1200, 35);
    expect(result).toBe(Math.round(result));
  });

  it("higher K gives bigger delta", () => {
    const lowK = applyEloUpdate(800, 1200, 10);
    const highK = applyEloUpdate(800, 1200, 40);
    expect(highK - 800).toBeGreaterThan(lowK - 800);
  });
});

// ---- calculateAllEloRatings ----

describe("calculateAllEloRatings", () => {
  it("initializes entity with no results at 800, provisional", () => {
    const entity = makeEntity({ results: [] });
    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority()],
      new Map(),
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.rating).toBe(ELO_INITIAL_RATING);
    expect(elo.provisional).toBe(true);
    expect(elo.matchCount).toBe(0);
    expect(elo.history).toHaveLength(0);
  });

  it("processes a single numeric result", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2024/2025", score: 85, scoreType: "numeric" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2024/2025", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.rating).toBeGreaterThan(ELO_INITIAL_RATING);
    expect(elo.matchCount).toBe(1);
    expect(elo.provisional).toBe(true);
    expect(elo.history).toHaveLength(1);
    expect(elo.history[0].delta).toBeGreaterThan(0);
  });

  it("processes a single award result", () => {
    const entity = makeEntity({
      results: [
        { competition: "la_iooc", season: "2024/2025", award: "gold", scoreType: "award" },
      ],
    });

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "la_iooc", acScore: 65, goldRate: 0.35 })],
      new Map(),
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.rating).toBeGreaterThan(ELO_INITIAL_RATING);
    expect(elo.matchCount).toBe(1);
  });

  it("marks as non-provisional after 3 results", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2022/2023", score: 80, scoreType: "numeric" },
        { competition: "evooleum", season: "2023/2024", score: 85, scoreType: "numeric" },
        { competition: "evooleum", season: "2024/2025", score: 90, scoreType: "numeric" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2022/2023", [50, 55, 60, 65, 70, 75, 80, 85, 90]],
      ["evooleum:2023/2024", [50, 55, 60, 65, 70, 75, 80, 85, 90]],
      ["evooleum:2024/2025", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.matchCount).toBe(3);
    expect(elo.provisional).toBe(false);
    // 3 competition results + 2 decay events (between each season)
    expect(elo.history).toHaveLength(5);
  });

  it("processes results in chronological order", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2024/2025", score: 90, scoreType: "numeric" },
        { competition: "evooleum", season: "2022/2023", score: 80, scoreType: "numeric" },
        { competition: "evooleum", season: "2023/2024", score: 85, scoreType: "numeric" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2022/2023", [50, 55, 60, 65, 70, 75, 80, 85, 90]],
      ["evooleum:2023/2024", [50, 55, 60, 65, 70, 75, 80, 85, 90]],
      ["evooleum:2024/2025", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    const competitionEvents = elo.history.filter((h) => !h.isDecayEvent);
    expect(competitionEvents[0].season).toBe("2022/2023");
    expect(competitionEvents[1].season).toBe("2023/2024");
    expect(competitionEvents[2].season).toBe("2024/2025");
  });

  it("handles multiple entities independently", () => {
    const entity1 = makeEntity({
      id: "entity-1",
      results: [{ competition: "evooleum", season: "2024/2025", score: 90, scoreType: "numeric" }],
    });
    const entity2 = makeEntity({
      id: "entity-2",
      results: [{ competition: "evooleum", season: "2024/2025", score: 80, scoreType: "numeric" }],
    });

    const distributions = new Map([
      ["evooleum:2024/2025", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity1, entity2],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal
    );

    const elo1 = result.get("entity-1")!;
    const elo2 = result.get("entity-2")!;
    expect(elo1.rating).toBeGreaterThan(ELO_INITIAL_RATING);
    expect(elo2.rating).toBeGreaterThan(ELO_INITIAL_RATING);
  });

  it("skips results without matching authority", () => {
    const entity = makeEntity({
      results: [
        { competition: "unknown_comp", season: "2024/2025", score: 85, scoreType: "numeric" },
      ],
    });

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum" })],
      new Map(),
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.rating).toBe(ELO_INITIAL_RATING);
    expect(elo.matchCount).toBe(0);
  });

  it("more selective competition (lower goldRate) gives more ELO", () => {
    const entitySelective = makeEntity({
      id: "entity-selective",
      results: [{ competition: "leone_doro_it", season: "2024/2025", award: "gold", scoreType: "award" }],
    });
    const entityEasy = makeEntity({
      id: "entity-easy",
      results: [{ competition: "ny_iooc", season: "2024/2025", award: "gold", scoreType: "award" }],
    });

    const result = calculateAllEloRatings(
      [entitySelective, entityEasy],
      [
        makeAuthority({ competitionId: "leone_doro_it", acScore: 80, goldRate: 0.04 }),
        makeAuthority({ competitionId: "ny_iooc", acScore: 65, goldRate: 0.71 }),
      ],
      new Map(),
      mockResolveMedal
    );

    const eloSelective = result.get("entity-selective")!;
    const eloEasy = result.get("entity-easy")!;
    expect(eloSelective.rating).toBeGreaterThan(eloEasy.rating);
  });

  it("uses fallback authority when exact season match not found", () => {
    const entity = makeEntity({
      results: [{ competition: "evooleum", season: "2025/2026", score: 85, scoreType: "numeric" }],
    });

    const distributions = new Map([
      ["evooleum:2024/2025", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", season: "2024/2025", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.matchCount).toBe(1);
    expect(elo.rating).toBeGreaterThan(ELO_INITIAL_RATING);
  });

  it("skips results when resolveMedal returns null", () => {
    const entity = makeEntity({
      results: [{ competition: "evooleum", season: "2024/2025", score: 60, scoreType: "numeric" }],
    });

    // Distribution where 60 is well below p30
    const distributions = new Map([
      ["evooleum:2024/2025", [55, 60, 65, 70, 75, 80, 85, 90, 92, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.matchCount).toBe(0);
    expect(elo.rating).toBe(ELO_INITIAL_RATING);
  });
});

// ---- Season Decay ----

describe("parseSeasonYear", () => {
  it("extracts the starting year from season format", () => {
    expect(parseSeasonYear("2023/2024")).toBe(2023);
    expect(parseSeasonYear("2024/2025")).toBe(2024);
  });
});

describe("applySeasonDecay", () => {
  it("regresses rating above 800 toward initial rating", () => {
    expect(applySeasonDecay(1200)).toBe(1000);
  });

  it("does not change rating at exactly initial rating", () => {
    expect(applySeasonDecay(ELO_INITIAL_RATING)).toBe(ELO_INITIAL_RATING);
  });

  it("increases rating below 800 toward initial rating", () => {
    expect(applySeasonDecay(600)).toBe(700);
  });
});

describe("Season decay in calculateAllEloRatings", () => {
  it("does not apply decay for results in the same season", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2024/2025", score: 85, scoreType: "numeric" },
        { competition: "la_iooc", season: "2024/2025", award: "gold", scoreType: "award" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2024/2025", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [
        makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 }),
        makeAuthority({ competitionId: "la_iooc", acScore: 65, goldRate: 0.35 }),
      ],
      distributions,
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.matchCount).toBe(2);
    expect(elo.history.filter((h) => h.isDecayEvent)).toHaveLength(0);
  });

  it("applies 1 decay event for consecutive seasons", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2023/2024", score: 85, scoreType: "numeric" },
        { competition: "evooleum", season: "2024/2025", score: 85, scoreType: "numeric" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2023/2024", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
      ["evooleum:2024/2025", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    const decayEvents = elo.history.filter((h) => h.isDecayEvent);
    expect(decayEvents).toHaveLength(1);
    expect(decayEvents[0].season).toBe("2024/2025");
    expect(decayEvents[0].delta).toBeLessThan(0);
  });

  it("applies 2 decay events for a 2-season gap", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2022/2023", score: 85, scoreType: "numeric" },
        { competition: "evooleum", season: "2024/2025", score: 85, scoreType: "numeric" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2022/2023", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
      ["evooleum:2024/2025", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    const decayEvents = elo.history.filter((h) => h.isDecayEvent);
    expect(decayEvents).toHaveLength(2);
    expect(decayEvents[0].season).toBe("2023/2024");
    expect(decayEvents[1].season).toBe("2024/2025");
    expect(decayEvents[1].ratingBefore).toBe(decayEvents[0].ratingAfter);
  });

  it("resets to initial rating after 4-season gap", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2020/2021", score: 85, scoreType: "numeric" },
        { competition: "evooleum", season: "2024/2025", score: 85, scoreType: "numeric" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2020/2021", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
      ["evooleum:2024/2025", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    const decayEvents = elo.history.filter((h) => h.isDecayEvent);
    expect(decayEvents).toHaveLength(4);
    expect(decayEvents[3].ratingAfter).toBe(ELO_INITIAL_RATING);
  });

  it("caps decay events at 4 for gaps longer than 4 seasons", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2018/2019", score: 85, scoreType: "numeric" },
        { competition: "evooleum", season: "2024/2025", score: 85, scoreType: "numeric" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2018/2019", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
      ["evooleum:2024/2025", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    const decayEvents = elo.history.filter((h) => h.isDecayEvent);
    expect(decayEvents).toHaveLength(4);
    expect(decayEvents[3].ratingAfter).toBe(ELO_INITIAL_RATING);
  });

  it("decay does not increment matchCount", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2023/2024", score: 85, scoreType: "numeric" },
        { competition: "evooleum", season: "2024/2025", score: 85, scoreType: "numeric" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2023/2024", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
      ["evooleum:2024/2025", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.matchCount).toBe(2);
    expect(elo.history).toHaveLength(3);
  });
});

// ---- Trailing decay (currentSeason parameter) ----

describe("Trailing decay with currentSeason", () => {
  it("applies trailing decay when entity last competed before currentSeason", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2023/2024", score: 85, scoreType: "numeric" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2023/2024", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal,
      "2024/2025"
    );

    const elo = result.get("test-entity-1")!;
    const decayEvents = elo.history.filter((h) => h.isDecayEvent);
    expect(decayEvents).toHaveLength(1);
    expect(decayEvents[0].season).toBe("2024/2025");
    expect(decayEvents[0].delta).toBeLessThan(0);
    expect(elo.rating).toBeLessThan(elo.history[0].ratingAfter);
  });

  it("does NOT apply trailing decay when entity competed in currentSeason", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2024/2025", score: 85, scoreType: "numeric" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2024/2025", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal,
      "2024/2025"
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.history.filter((h) => h.isDecayEvent)).toHaveLength(0);
  });

  it("does NOT apply trailing decay when currentSeason is not provided", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2023/2024", score: 85, scoreType: "numeric" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2023/2024", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.history.filter((h) => h.isDecayEvent)).toHaveLength(0);
  });

  it("applies trailing hard reset for 4+ season gap to currentSeason", () => {
    const entity = makeEntity({
      results: [
        { competition: "evooleum", season: "2020/2021", score: 85, scoreType: "numeric" },
      ],
    });

    const distributions = new Map([
      ["evooleum:2020/2021", [50, 55, 60, 65, 70, 75, 80, 85, 90, 95]],
    ]);

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority({ competitionId: "evooleum", acScore: 71, goldRate: 0.30 })],
      distributions,
      mockResolveMedal,
      "2024/2025"
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.history.filter((h) => h.isDecayEvent)).toHaveLength(4);
    expect(elo.rating).toBe(ELO_INITIAL_RATING);
  });

  it("does not apply trailing decay to entities that never competed", () => {
    const entity = makeEntity({ results: [] });

    const result = calculateAllEloRatings(
      [entity],
      [makeAuthority()],
      new Map(),
      mockResolveMedal,
      "2024/2025"
    );

    const elo = result.get("test-entity-1")!;
    expect(elo.rating).toBe(ELO_INITIAL_RATING);
    expect(elo.history).toHaveLength(0);
  });
});

// ---- Constants ----

describe("ELO constants", () => {
  it("initial rating is 800", () => {
    expect(ELO_INITIAL_RATING).toBe(800);
  });

  it("calibration threshold is 3 matches", () => {
    expect(ELO_CALIBRATION_MATCHES).toBe(3);
  });

  it("decay retention is 0.50", () => {
    expect(ELO_DECAY_RETENTION).toBe(0.50);
  });

  it("max inactive seasons is 4", () => {
    expect(ELO_MAX_INACTIVE_SEASONS).toBe(4);
  });

  it("selectivity anchors are sorted by goldRate ascending", () => {
    for (let i = 1; i < SELECTIVITY_ANCHORS.length; i++) {
      expect(SELECTIVITY_ANCHORS[i].goldRate).toBeGreaterThan(
        SELECTIVITY_ANCHORS[i - 1].goldRate
      );
    }
  });

  it("selectivity anchors have decreasing ratings", () => {
    for (let i = 1; i < SELECTIVITY_ANCHORS.length; i++) {
      expect(SELECTIVITY_ANCHORS[i].rating).toBeLessThan(
        SELECTIVITY_ANCHORS[i - 1].rating
      );
    }
  });
});
