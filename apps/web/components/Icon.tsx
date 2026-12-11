const PATHS = {
  home: "M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15Zm3 4.5-1.8 4.2L7 13l1.8-4.2Z",
  quests: "M3 5.5 4.5 7 7 4.5M3 12.5 4.5 14 7 11.5M10 6h7M10 13h7",
  camos: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0-1.5v4m0 7v4M1.5 10h4m9 0h4",
  gta6: "M10 17.5s5.5-4.8 5.5-9a5.5 5.5 0 0 0-11 0c0 4.2 5.5 9 5.5 9Zm0-11a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
  // A grass block: top face and the two sides.
  minecraft: "M10 2.5 17 6.25v7.5L10 17.5 3 13.75v-7.5Zm-7 3.75L10 10l7-3.75M10 10v7.5",
  // A Pokéball: All the Mons (5.17).
  atmons:
    "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm-7 7h4.5m5 0H17M10 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
  // A pickaxe: Vanilla Minecraft (5.17).
  vanilla: "M4 16l7.5-7.5M8 4.5c3.5 0 6.5 1.8 7.5 5.5m-4-1.5 2.5-2.5",
  // A sky star: ATM10 To The Sky (5.17).
  atm10tts: "M10 2.5 11.7 6.8 16.5 7.5 13 10.6 14 15.2 10 12.8 6 15.2 7 10.6 3.5 7.5 8.3 6.8Z",
  // A cozy house: Homestead (5.17).
  homestead: "M3 9.5 10 3.5l7 6M5 8v8.5h10V8M8.5 16.5v-4.5h3v4.5",
  // A spoked flywheel: All of Create (5.17).
  allofcreate:
    "M10 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm0-4.5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 0v4.5m0 5V17M3.9 6.5l3.9 2.25m4.4 2.5 3.9 2.25M16.1 6.5l-3.9 2.25m-4.4 2.5-3.9 2.25",
  // An open book: quest book or advancements (5.17).
  book: "M3 4.5h4.5a2.5 2.5 0 0 1 2.5 2.5v9.5a2 2 0 0 0-2-2H3Zm14 0h-4.5A2.5 2.5 0 0 0 10 7v9.5a2 2 0 0 1 2-2H17Z",
  // A gear: the builds and automation library.
  builds:
    "M10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0-4.5v2.5m0 10v2.5M2.5 10H5m10 0h2.5M4.7 4.7l1.8 1.8m7 7 1.8 1.8m0-10.6-1.8 1.8m-7 7-1.8 1.8",
  planner: "M3.5 4.5h13v12h-13Zm0 4h13M7 2.5v4m6-4v4",
  ledger: "M4.5 3.5h11v13h-11Zm3 4h5m-5 3h5m-5 3h3",
  coach: "M3 14l4-4 3 2.5L16.5 6M12.5 6h4v4",
  roadmap: "M5 17.5V3m0 .5h10l-2.5 3.5L15 10.5H5",
  friends:
    "M7.5 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-5 7c0-3 2-4.5 5-4.5s5 1.5 5 4.5m0-7a2.7 2.7 0 0 0 0-5.4M14 12.2c2.2.4 3.5 1.8 3.5 4.3",
  settings: "M3 6h8m4 0h2M3 14h2m4 0h8M13 4v4M7 12v4",
  more: "M4 10h.5m5.25 0h.5m5.25 0h.5",
  // A padlock, closed and open: a quest the AI may not change on its own (7.1).
  lock: "M5.5 9h9v8h-9Zm2 0V6.5a2.5 2.5 0 0 1 5 0V9",
  unlock: "M5.5 9h9v8h-9Zm2 0V6.5a2.5 2.5 0 0 1 5 0",
  // An arrow into a tray: the mod's download.
  download: "M10 3v9m-3.5-3.5L10 12l3.5-3.5M3.5 13.5v3h13v-3",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="nav-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d={PATHS[name]}
        stroke="currentColor"
        strokeWidth={name === "more" ? 3 : 1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
