// Recorded shapes of the three APIs (from their docs, 2026-12-11), for tests.
export const STEAM_ID = "76561198000000042";
export const FACEIT_ID = "f-player-1";

export const faceitPlayer = {
  player_id: FACEIT_ID,
  nickname: "evan_fc",
  games: { cs2: { faceit_elo: 1840, skill_level: 8, game_player_id: STEAM_ID } },
};

export const faceitHistory = (ids: [string, number][]) => ({
  items: ids.map(([id, t]) => ({
    match_id: id,
    status: "finished",
    started_at: t - 2400,
    finished_at: t,
    faceit_url: `https://www.faceit.com/{lang}/cs2/room/${id}`,
  })),
});

export const faceitStats = (mine = 0) => ({
  rounds: [
    {
      round_stats: { Map: "de_mirage", Score: "13 / 9", Rounds: "22", Winner: "t1" },
      teams: [0, 1].map((t) => ({
        team_id: `t${t + 1}`,
        team_stats: { "Final Score": t === 0 ? "13" : "9" },
        players: [
          {
            player_id: t === mine ? FACEIT_ID : `other-${t}`,
            player_stats: {
              Kills: "21",
              Deaths: "14",
              Assists: "5",
              "K/D Ratio": "1.5",
              "Headshots %": "48",
              ADR: "92.4",
              MVPs: "4",
              Result: t === 0 ? "1" : "0",
            },
          },
        ],
      })),
    },
  ],
});

export const leetifyProfileBody = {
  steam64_id: STEAM_ID,
  name: "evan",
  winrate: 0.54,
  total_matches: 310,
  rating: { aim: 71.2, positioning: 55.4, utility: 48.9, clutch: 0.12, opening: 0.03 },
  ranks: { leetify: 2.1, premier: 18250, faceit: 8, faceit_elo: 1840 },
  recent_matches: [
    {
      id: "lm1",
      finished_at: "2026-12-10T20:00:00Z",
      data_source: "matchmaking",
      outcome: "win",
      map_name: "de_ancient",
      leetify_rating: 0.04,
      score: [13, 10],
    },
  ],
};

/** A fetch that answers by URL substring; records the calls. */
export function fakeFetch(routes: [string, () => Response][]) {
  const calls: string[] = [];
  const f = async (url: string) => {
    calls.push(url);
    const hit = routes.find(([k]) => url.includes(k));
    return hit ? hit[1]() : new Response("{}", { status: 404 });
  };
  return Object.assign(f, { calls });
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
