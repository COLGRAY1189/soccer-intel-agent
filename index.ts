import { createAgent } from "@lucid-agents/core";
import { http } from "@lucid-agents/http";
import { payments, paymentsFromEnv } from "@lucid-agents/payments";
import { createAgentApp } from "@lucid-agents/hono";
import { z } from "zod";

// ESPN unofficial API — no auth required
const ESPN_BASE = "https://site.api.espn.com/apis/site/v2/sports/soccer";

const SUPPORTED_LEAGUES: Record<string, string> = {
  "eng.1": "English Premier League",
  "esp.1": "Spanish La Liga",
  "ger.1": "German Bundesliga",
  "ita.1": "Italian Serie A",
  "fra.1": "French Ligue 1",
  "usa.1": "MLS",
  "mex.1": "Liga MX",
  "uefa.champions": "UEFA Champions League",
  "uefa.europa": "UEFA Europa League",
};

// ── Helpers ──────────────────────────────────────────────────────────────────

async function fetchJson(url: string): Promise<any> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`ESPN API error ${res.status}: ${url}`);
  return res.json();
}

function leagueCode(input: string): string {
  const lower = input.toLowerCase().trim();
  // Allow lookup by name or code
  const nameMap: Record<string, string> = {
    "premier league": "eng.1",
    "epl": "eng.1",
    "la liga": "esp.1",
    "bundesliga": "ger.1",
    "serie a": "ita.1",
    "ligue 1": "fra.1",
    "mls": "usa.1",
    "liga mx": "mex.1",
    "champions league": "uefa.champions",
    "ucl": "uefa.champions",
    "europa league": "uefa.europa",
    "uel": "uefa.europa",
  };
  return nameMap[lower] ?? lower;
}

function validateLeague(code: string): string {
  if (!SUPPORTED_LEAGUES[code]) {
    const supported = Object.entries(SUPPORTED_LEAGUES)
      .map(([k, v]) => `${k} (${v})`)
      .join(", ");
    throw new Error(`Unsupported league "${code}". Supported: ${supported}`);
  }
  return code;
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatTime(dateStr: string, tz: string): string {
  try {
    return new Date(dateStr).toLocaleTimeString("en-US", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return new Date(dateStr).toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
}

function matchStatus(competition: any): string {
  const status = competition.status?.type?.name ?? "STATUS_UNKNOWN";
  if (status === "STATUS_IN_PROGRESS") return "LIVE";
  if (status === "STATUS_HALFTIME") return "HALFTIME";
  if (status === "STATUS_FULL_TIME" || status === "STATUS_FINAL") return "FINAL";
  if (status === "STATUS_SCHEDULED") return "SCHEDULED";
  if (status === "STATUS_POSTPONED") return "POSTPONED";
  if (status === "STATUS_CANCELED" || status === "STATUS_CANCELLED") return "CANCELLED";
  return status.replace("STATUS_", "");
}

function extractScore(competitor: any): number {
  return parseInt(competitor.score ?? "0", 10);
}

// ── Agent Setup ──────────────────────────────────────────────────────────────

const agent = await createAgent({
  name: "soccer-intel-agent",
  version: "1.0.0",
  description:
    "Real-time global soccer intelligence covering 9+ leagues — Premier League, La Liga, Bundesliga, Serie A, Ligue 1, MLS, Liga MX, Champions League, Europa League. Get standings, live scores, team profiles, top scorers, and comprehensive match day reports. Powered by x402 micropayments on Base.",
})
  .use(http())
  .use(
    payments({
      config: paymentsFromEnv(),
      storage: { type: "in-memory" },
    })
  )
  .build();

const { app, addEntrypoint } = await createAgentApp(agent);

// ── Endpoint 1: overview (FREE) ─────────────────────────────────────────────

addEntrypoint({
  key: "overview",
  description:
    "Free overview of the Soccer Intel Agent — supported leagues, available endpoints, and pricing.",
  input: z.object({}),
  output: z.object({
    agent: z.string(),
    description: z.string(),
    supported_leagues: z.record(z.string(), z.string()),
    endpoints: z.array(
      z.object({ key: z.string(), price: z.string(), description: z.string() })
    ),
    data_source: z.string(),
  }),
  async handler() {
    return {
      output: {
        agent: "soccer-intel-agent v1.0.0",
        description:
          "Real-time global soccer intelligence across 9+ leagues. Standings, scores, team profiles, top scorers, and full match day reports.",
        supported_leagues: SUPPORTED_LEAGUES,
        endpoints: [
          { key: "overview", price: "FREE", description: "This overview" },
          {
            key: "standings",
            price: "$0.001",
            description: "Full league table with points, W/D/L, goal difference",
          },
          {
            key: "scores",
            price: "$0.002",
            description: "Live and recent match scores with status",
          },
          {
            key: "team-profile",
            price: "$0.002",
            description: "Team info, roster, and recent results",
          },
          {
            key: "top-scorers",
            price: "$0.003",
            description: "League top scorers with goals, assists, appearances",
          },
          {
            key: "report",
            price: "$0.005",
            description: "Full match day intelligence report for a league",
          },
        ],
        data_source: "ESPN (unofficial, no auth required)",
      },
    };
  },
});

// ── Endpoint 2: standings ($0.001) ──────────────────────────────────────────

addEntrypoint({
  key: "standings",
  description:
    "Get the current league standings table — position, team, matches played, W/D/L, goals for/against, goal difference, and points.",
  price: "0.001",
  input: z.object({
    league: z
      .string()
      .describe(
        'League code or name, e.g. "eng.1", "premier league", "la liga", "bundesliga"'
      ),
  }),
  output: z.object({
    league: z.string(),
    league_name: z.string(),
    season: z.string(),
    standings: z.array(
      z.object({
        rank: z.number(),
        team: z.string(),
        team_id: z.string(),
        played: z.number(),
        wins: z.number(),
        draws: z.number(),
        losses: z.number(),
        goals_for: z.number(),
        goals_against: z.number(),
        goal_difference: z.number(),
        points: z.number(),
      })
    ),
    retrieved_at: z.string(),
  }),
  async handler({ input }) {
    const code = validateLeague(leagueCode(input.league));
    const data = await fetchJson(`${ESPN_BASE}/${code}/standings`);

    const entries =
      data.children?.[0]?.standings?.entries ??
      data.standings?.[0]?.entries ??
      [];

    const standings = entries
      .map((entry: any) => {
        const stats = (entry.stats ?? []).reduce(
          (acc: Record<string, number>, s: any) => {
            acc[s.name ?? s.abbreviation] = s.value ?? 0;
            return acc;
          },
          {} as Record<string, number>
        );

        return {
          rank: stats.rank ?? stats.gamesPlayed ?? 0,
          team: entry.team?.displayName ?? entry.team?.name ?? "Unknown",
          team_id: String(entry.team?.id ?? ""),
          played: stats.gamesPlayed ?? 0,
          wins: stats.wins ?? 0,
          draws: stats.ties ?? stats.draws ?? 0,
          losses: stats.losses ?? 0,
          goals_for: stats.pointsFor ?? 0,
          goals_against: stats.pointsAgainst ?? 0,
          goal_difference: stats.pointDifferential ?? 0,
          points: stats.points ?? 0,
        };
      })
      .sort((a: any, b: any) => b.points - a.points || b.goal_difference - a.goal_difference)
      .map((t: any, i: number) => ({ ...t, rank: i + 1 }));

    return {
      output: {
        league: code,
        league_name: SUPPORTED_LEAGUES[code],
        season: data.seasons?.[0]?.year?.toString() ?? new Date().getFullYear().toString(),
        standings,
        retrieved_at: new Date().toISOString(),
      },
    };
  },
});

// ── Endpoint 3: scores ($0.002) ─────────────────────────────────────────────

addEntrypoint({
  key: "scores",
  description:
    "Get live and recent match scores — includes status (LIVE, HALFTIME, FINAL, SCHEDULED), scorelines, and match details.",
  price: "0.002",
  input: z.object({
    league: z
      .string()
      .describe(
        'League code or name, e.g. "eng.1", "premier league", "bundesliga"'
      ),
    date: z
      .string()
      .optional()
      .describe("Date in YYYY-MM-DD format (defaults to today)"),
  }),
  output: z.object({
    league: z.string(),
    league_name: z.string(),
    date: z.string(),
    matches: z.array(
      z.object({
        match_id: z.string(),
        status: z.string(),
        home_team: z.string(),
        away_team: z.string(),
        home_score: z.number(),
        away_score: z.number(),
        kickoff: z.string(),
        venue: z.string(),
        clock: z.string(),
      })
    ),
    total_matches: z.number(),
    retrieved_at: z.string(),
  }),
  async handler({ input }) {
    const code = validateLeague(leagueCode(input.league));
    const dateParam = input.date
      ? `?dates=${input.date.replace(/-/g, "")}`
      : "";
    const data = await fetchJson(
      `${ESPN_BASE}/${code}/scoreboard${dateParam}`
    );

    const events = data.events ?? [];
    const matches = events.map((event: any) => {
      const comp = event.competitions?.[0] ?? {};
      const home = comp.competitors?.find((c: any) => c.homeAway === "home");
      const away = comp.competitors?.find((c: any) => c.homeAway === "away");

      return {
        match_id: String(event.id ?? ""),
        status: matchStatus(comp),
        home_team: home?.team?.displayName ?? "Unknown",
        away_team: away?.team?.displayName ?? "Unknown",
        home_score: home ? extractScore(home) : 0,
        away_score: away ? extractScore(away) : 0,
        kickoff: event.date ?? "",
        venue: comp.venue?.fullName ?? "TBD",
        clock: comp.status?.displayClock ?? "",
      };
    });

    return {
      output: {
        league: code,
        league_name: SUPPORTED_LEAGUES[code],
        date: input.date ?? new Date().toISOString().split("T")[0],
        matches,
        total_matches: matches.length,
        retrieved_at: new Date().toISOString(),
      },
    };
  },
});

// ── Endpoint 4: team-profile ($0.002) ───────────────────────────────────────

addEntrypoint({
  key: "team-profile",
  description:
    "Get a team profile — name, venue, logo, colors, full roster with positions, and recent match results.",
  price: "0.002",
  input: z.object({
    league: z
      .string()
      .describe('League code or name, e.g. "eng.1", "premier league"'),
    team_id: z
      .string()
      .describe(
        "ESPN team ID (get from standings endpoint) or team name to search"
      ),
  }),
  output: z.object({
    team: z.object({
      id: z.string(),
      name: z.string(),
      short_name: z.string(),
      logo: z.string(),
      venue: z.string(),
      venue_capacity: z.number(),
    }),
    roster: z.array(
      z.object({
        name: z.string(),
        position: z.string(),
        jersey: z.string(),
        nationality: z.string(),
        age: z.number(),
      })
    ),
    recent_results: z.array(
      z.object({
        date: z.string(),
        opponent: z.string(),
        result: z.string(),
        score: z.string(),
      })
    ),
    retrieved_at: z.string(),
  }),
  async handler({ input }) {
    const code = validateLeague(leagueCode(input.league));
    let teamId = input.team_id;

    // If team_id is not numeric, search by name
    if (!/^\d+$/.test(teamId)) {
      const teamsData = await fetchJson(`${ESPN_BASE}/${code}/teams`);
      const teams = teamsData.sports?.[0]?.leagues?.[0]?.teams ?? [];
      const match = teams.find(
        (t: any) =>
          t.team?.displayName?.toLowerCase().includes(teamId.toLowerCase()) ||
          t.team?.shortDisplayName
            ?.toLowerCase()
            .includes(teamId.toLowerCase()) ||
          t.team?.abbreviation?.toLowerCase() === teamId.toLowerCase()
      );
      if (!match) throw new Error(`Team "${teamId}" not found in ${code}`);
      teamId = String(match.team.id);
    }

    // Fetch team info and roster in parallel
    const [teamData, rosterData, scheduleData] = await Promise.all([
      fetchJson(`${ESPN_BASE}/${code}/teams/${teamId}`),
      fetchJson(`${ESPN_BASE}/${code}/teams/${teamId}/roster`).catch(
        () => null
      ),
      fetchJson(`${ESPN_BASE}/${code}/teams/${teamId}/schedule`).catch(
        () => null
      ),
    ]);

    const team = teamData.team ?? teamData;
    const roster = (
      rosterData?.athletes ??
      rosterData?.team?.athletes ??
      []
    ).flatMap((group: any) =>
      (group.items ?? [group]).map((p: any) => ({
        name: p.displayName ?? p.fullName ?? "Unknown",
        position: p.position?.displayName ?? p.position?.name ?? group.position ?? "Unknown",
        jersey: p.jersey ?? "",
        nationality: p.citizenship ?? p.nationality ?? p.flag?.alt ?? "",
        age: p.age ?? 0,
      }))
    );

    // Recent results — last 5 completed matches
    const events = scheduleData?.events ?? [];
    const recent_results = events
      .filter(
        (e: any) =>
          e.competitions?.[0]?.status?.type?.completed === true
      )
      .slice(-5)
      .map((e: any) => {
        const comp = e.competitions[0];
        const home = comp.competitors?.find(
          (c: any) => c.homeAway === "home"
        );
        const away = comp.competitors?.find(
          (c: any) => c.homeAway === "away"
        );
        const isHome = String(home?.team?.id) === teamId;
        const opponent = isHome
          ? away?.team?.displayName ?? "Unknown"
          : home?.team?.displayName ?? "Unknown";
        const teamScore = isHome
          ? extractScore(home)
          : extractScore(away);
        const oppScore = isHome
          ? extractScore(away)
          : extractScore(home);
        const result =
          teamScore > oppScore ? "W" : teamScore < oppScore ? "L" : "D";

        return {
          date: formatDate(e.date),
          opponent,
          result,
          score: `${teamScore}-${oppScore}`,
        };
      });

    return {
      output: {
        team: {
          id: String(team.id ?? teamId),
          name: team.displayName ?? team.name ?? "Unknown",
          short_name: team.shortDisplayName ?? team.abbreviation ?? "",
          logo: team.logos?.[0]?.href ?? "",
          venue: team.franchise?.venue?.fullName ?? team.venue?.fullName ?? "",
          venue_capacity:
            team.franchise?.venue?.capacity ?? team.venue?.capacity ?? 0,
        },
        roster: roster.slice(0, 30),
        recent_results,
        retrieved_at: new Date().toISOString(),
      },
    };
  },
});

// ── Endpoint 5: top-scorers ($0.003) ────────────────────────────────────────

addEntrypoint({
  key: "top-scorers",
  description:
    "Get the league's top scorers — goals, assists, appearances, and minutes played.",
  price: "0.003",
  input: z.object({
    league: z
      .string()
      .describe('League code or name, e.g. "eng.1", "premier league"'),
    limit: z
      .number()
      .optional()
      .describe("Number of top scorers to return (default 20, max 50)"),
  }),
  output: z.object({
    league: z.string(),
    league_name: z.string(),
    top_scorers: z.array(
      z.object({
        rank: z.number(),
        player: z.string(),
        team: z.string(),
        goals: z.number(),
        assists: z.number(),
        appearances: z.number(),
        minutes: z.number(),
        goals_per_game: z.number(),
      })
    ),
    total_returned: z.number(),
    retrieved_at: z.string(),
  }),
  async handler({ input }) {
    const code = validateLeague(leagueCode(input.league));
    const limit = Math.min(input.limit ?? 20, 50);

    // Fetch all teams, then gather scorers from rosters
    const teamsData = await fetchJson(`${ESPN_BASE}/${code}/teams`);
    const teams = teamsData.sports?.[0]?.leagues?.[0]?.teams ?? [];

    // Collect top scorers by fetching team stats
    // ESPN scoreboard has a "leaders" section we can tap
    const scoreboardData = await fetchJson(`${ESPN_BASE}/${code}/scoreboard`);
    const leaders = scoreboardData.leagues?.[0]?.leaders ?? [];

    // Try to get season leaders from the league data
    let scorers: any[] = [];

    // Approach: fetch stats leaders from the core API
    try {
      const statsUrl = `https://sports.core.api.espn.com/v2/sports/soccer/leagues/${code}/seasons/${new Date().getFullYear()}/types/1/leaders?limit=${limit}`;
      const statsData = await fetchJson(statsUrl);

      // The leaders endpoint returns categories
      const goalCategory = statsData.categories?.find(
        (c: any) =>
          c.name === "goals" || c.displayName === "Goals"
      );

      if (goalCategory?.leaders) {
        // Each leader has a ref to the athlete
        const leaderEntries = goalCategory.leaders.slice(0, limit);
        scorers = await Promise.all(
          leaderEntries.map(async (leader: any, idx: number) => {
            let playerName = "Unknown";
            let teamName = "Unknown";
            try {
              if (leader.athlete?.$ref) {
                const athlete = await fetchJson(leader.athlete.$ref);
                playerName = athlete.displayName ?? "Unknown";
                teamName = athlete.team?.displayName ?? "Unknown";
              }
            } catch {
              // Fallback
            }
            return {
              rank: idx + 1,
              player: playerName,
              team: teamName,
              goals: leader.value ?? 0,
              assists: 0,
              appearances: 0,
              minutes: 0,
              goals_per_game: 0,
            };
          })
        );
      }
    } catch {
      // Core API failed, fallback to team-by-team approach
    }

    // Fallback: scan each team's roster for stats
    if (scorers.length === 0) {
      const allPlayers: any[] = [];

      // Fetch up to 6 teams in parallel batches to avoid overloading
      const teamIds = teams.slice(0, 20).map((t: any) => ({
        id: String(t.team.id),
        name: t.team.displayName,
      }));

      const batchSize = 5;
      for (let i = 0; i < teamIds.length; i += batchSize) {
        const batch = teamIds.slice(i, i + batchSize);
        const results = await Promise.all(
          batch.map(async (tm: any) => {
            try {
              const roster = await fetchJson(
                `${ESPN_BASE}/${code}/teams/${tm.id}/roster`
              );
              const athletes =
                roster?.athletes?.flatMap(
                  (group: any) => group.items ?? [group]
                ) ?? [];
              return athletes.map((p: any) => {
                const stats = (p.statistics ?? []).reduce(
                  (acc: Record<string, number>, s: any) => {
                    acc[s.name ?? s.abbreviation] = s.value ?? 0;
                    return acc;
                  },
                  {} as Record<string, number>
                );
                return {
                  player: p.displayName ?? "Unknown",
                  team: tm.name,
                  goals:
                    stats.totalGoals ?? stats.goals ?? stats.scoringGoals ?? 0,
                  assists: stats.goalAssists ?? stats.assists ?? 0,
                  appearances:
                    stats.appearances ?? stats.gamesPlayed ?? 0,
                  minutes: stats.minutesPlayed ?? 0,
                };
              });
            } catch {
              return [];
            }
          })
        );
        allPlayers.push(...results.flat());
      }

      scorers = allPlayers
        .filter((p) => p.goals > 0)
        .sort((a, b) => b.goals - a.goals || b.assists - a.assists)
        .slice(0, limit)
        .map((p, i) => ({
          rank: i + 1,
          ...p,
          goals_per_game:
            p.appearances > 0
              ? Math.round((p.goals / p.appearances) * 100) / 100
              : 0,
        }));
    }

    return {
      output: {
        league: code,
        league_name: SUPPORTED_LEAGUES[code],
        top_scorers: scorers,
        total_returned: scorers.length,
        retrieved_at: new Date().toISOString(),
      },
    };
  },
});

// ── Endpoint 6: report ($0.005) ─────────────────────────────────────────────

addEntrypoint({
  key: "report",
  description:
    "Comprehensive match day intelligence report — today's matches, current standings snapshot, and league context for a given league.",
  price: "0.005",
  input: z.object({
    league: z
      .string()
      .describe(
        'League code or name, e.g. "eng.1", "premier league", "bundesliga"'
      ),
    timezone: z
      .string()
      .optional()
      .describe('Timezone for match times, e.g. "America/New_York" (default UTC)'),
  }),
  output: z.object({
    league: z.string(),
    league_name: z.string(),
    report_date: z.string(),
    todays_matches: z.array(
      z.object({
        status: z.string(),
        home_team: z.string(),
        away_team: z.string(),
        home_score: z.number(),
        away_score: z.number(),
        kickoff: z.string(),
        venue: z.string(),
      })
    ),
    standings_top_5: z.array(
      z.object({
        rank: z.number(),
        team: z.string(),
        played: z.number(),
        points: z.number(),
        goal_difference: z.number(),
      })
    ),
    standings_bottom_3: z.array(
      z.object({
        rank: z.number(),
        team: z.string(),
        played: z.number(),
        points: z.number(),
        goal_difference: z.number(),
      })
    ),
    league_news: z.array(
      z.object({ headline: z.string(), published: z.string() })
    ),
    summary: z.string(),
    retrieved_at: z.string(),
  }),
  async handler({ input }) {
    const code = validateLeague(leagueCode(input.league));
    const tz = input.timezone ?? "UTC";

    // Fetch scores, standings, and news in parallel
    const [scoresData, standingsData, newsData] = await Promise.all([
      fetchJson(`${ESPN_BASE}/${code}/scoreboard`),
      fetchJson(`${ESPN_BASE}/${code}/standings`).catch(() => null),
      fetchJson(`${ESPN_BASE}/${code}/news`).catch(() => null),
    ]);

    // Today's matches
    const events = scoresData.events ?? [];
    const todays_matches = events.map((event: any) => {
      const comp = event.competitions?.[0] ?? {};
      const home = comp.competitors?.find((c: any) => c.homeAway === "home");
      const away = comp.competitors?.find((c: any) => c.homeAway === "away");
      return {
        status: matchStatus(comp),
        home_team: home?.team?.displayName ?? "Unknown",
        away_team: away?.team?.displayName ?? "Unknown",
        home_score: home ? extractScore(home) : 0,
        away_score: away ? extractScore(away) : 0,
        kickoff: formatTime(event.date ?? "", tz),
        venue: comp.venue?.fullName ?? "TBD",
      };
    });

    // Standings
    const entries =
      standingsData?.children?.[0]?.standings?.entries ??
      standingsData?.standings?.[0]?.entries ??
      [];

    const fullStandings = entries
      .map((entry: any) => {
        const stats = (entry.stats ?? []).reduce(
          (acc: Record<string, number>, s: any) => {
            acc[s.name ?? s.abbreviation] = s.value ?? 0;
            return acc;
          },
          {} as Record<string, number>
        );
        return {
          rank: 0,
          team: entry.team?.displayName ?? "Unknown",
          played: stats.gamesPlayed ?? 0,
          points: stats.points ?? 0,
          goal_difference: stats.pointDifferential ?? 0,
        };
      })
      .sort(
        (a: any, b: any) =>
          b.points - a.points || b.goal_difference - a.goal_difference
      )
      .map((t: any, i: number) => ({ ...t, rank: i + 1 }));

    const standings_top_5 = fullStandings.slice(0, 5);
    const standings_bottom_3 = fullStandings.slice(-3);

    // News
    const articles = newsData?.articles ?? [];
    const league_news = articles.slice(0, 5).map((a: any) => ({
      headline: a.headline ?? "",
      published: a.published ?? "",
    }));

    // Summary
    const liveCount = todays_matches.filter(
      (m: any) => m.status === "LIVE" || m.status === "HALFTIME"
    ).length;
    const finalCount = todays_matches.filter(
      (m: any) => m.status === "FINAL"
    ).length;
    const scheduledCount = todays_matches.filter(
      (m: any) => m.status === "SCHEDULED"
    ).length;
    const leader = standings_top_5[0];

    let summary = `${SUPPORTED_LEAGUES[code]} Match Day Report: `;
    if (todays_matches.length === 0) {
      summary += "No matches scheduled for today. ";
    } else {
      if (liveCount > 0) summary += `${liveCount} match(es) LIVE. `;
      if (finalCount > 0) summary += `${finalCount} completed. `;
      if (scheduledCount > 0) summary += `${scheduledCount} upcoming. `;
    }
    if (leader) {
      summary += `${leader.team} leads the table with ${leader.points} points.`;
    }

    return {
      output: {
        league: code,
        league_name: SUPPORTED_LEAGUES[code],
        report_date: new Date().toISOString().split("T")[0],
        todays_matches,
        standings_top_5,
        standings_bottom_3,
        league_news,
        summary,
        retrieved_at: new Date().toISOString(),
      },
    };
  },
});

// ── Server ───────────────────────────────────────────────────────────────────

const port = parseInt(process.env.PORT ?? "3000");
export default {
  port,
  fetch: app.fetch,
};

console.log(`Soccer Intel Agent running on http://localhost:${port}`);
