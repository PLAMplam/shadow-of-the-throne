/**
 * Map Loader & Encounter Table Manager
 * รองรับทั้ง enemies.json แบบใหม่ (common_monsters / quest_and_bounty_bosses / story_bosses / superbosses)
 * และกรองตาม zone_id (string หรือ number) + time_condition (day / night / night_only)
 */
export const ZONE_FILES = [
  "zone1_castle_woods.json",
  "zone2_mines_ice.json",
  "zone3_sky_seals.json",
  "zone4_sea_ruins.json",
  "zone5_volcano_ruin.json",
  "zone6_spire_100f.json"
];

function normalizeEntity(e, categoryFallback = "enemy") {
  const s = e.stats || e;
  return {
    ...e,
    category: e.category || (categoryFallback === "boss" ? "boss" : "enemy"),
    name: e.name_th ? `${e.name_th} (${e.name})` : e.name,
    hp: s.hp ?? e.hp ?? 100,
    atk: s.atk ?? e.atk ?? 15,
    def: s.def ?? e.def ?? 8,
    mag: s.mag ?? e.mag ?? 10,
    spd: s.spd ?? e.spd ?? 10,
    exp: e.exp ?? (categoryFallback === "boss" ? 500 : 25),
    gold: e.gold ?? (categoryFallback === "boss" ? 400 : 18),
    time_condition: e.time_condition || e.time_of_day || "any"
  };
}

function matchesTime(cond, timeOfDay) {
  if (!cond || cond === "any") return true;
  if (cond === "night_only" || cond === "night") return timeOfDay === "night";
  if (cond === "day_only" || cond === "day") return timeOfDay === "day";
  return true;
}

function matchesZone(entityZone, mapData) {
  if (!entityZone || !mapData) return false;
  if (typeof entityZone === "string") return entityZone === mapData.id;
  return Number(entityZone) === Number(mapData.zone_id ?? mapData.zone);
}

export class MapLoader {
  constructor(enemyDb) {
    this.enemyDb = enemyDb;
    this.cache = new Map();
    this.currentMap = null;

    // Flatten normalized pools for quick lookups
    this.enemies = (enemyDb.common_monsters || enemyDb.enemies || []).map((e) => normalizeEntity(e, "enemy"));
    const bossSources = [
      ...(enemyDb.quest_and_bounty_bosses || []),
      ...(enemyDb.story_bosses || []),
      ...(enemyDb.superbosses || []),
      ...(enemyDb.bosses || [])
    ];
    this.bosses = bossSources.map((b) => normalizeEntity(b, "boss"));
  }

  async loadZone(zoneIndex) {
    const file = ZONE_FILES[zoneIndex - 1] || ZONE_FILES[0];
    if (this.cache.has(file)) {
      this.currentMap = this.cache.get(file);
      return this.currentMap;
    }
    const res = await fetch(`maps/${file}`);
    if (!res.ok) throw new Error(`โหลดแผนที่ไม่ได้: ${file}`);
    const data = await res.json();
    this.cache.set(file, data);
    this.currentMap = data;
    return data;
  }

  async listZones() {
    const list = [];
    for (let i = 1; i <= ZONE_FILES.length; i++) {
      const m = await this.loadZone(i);
      list.push({ id: m.id, zone_id: m.zone_id, zone: m.zone, name: m.name, act: m.act, levelRange: m.levelRange });
    }
    return list;
  }

  rollEncounter(mapData = this.currentMap, timeOfDay = "day") {
    if (!mapData) return [];
    let pool = this.enemies.filter((e) => matchesZone(e.zone_id, mapData) && matchesTime(e.time_condition, timeOfDay));
    if (!pool.length) {
      pool = this.enemies.filter((e) => matchesTime(e.time_condition, timeOfDay));
    }
    if (!pool.length) pool = this.enemies;

    const count = Math.min(3, 1 + Math.floor(Math.random() * 2));
    const result = [];
    for (let i = 0; i < count; i++) {
      const picked = pool[Math.floor(Math.random() * pool.length)];
      if (picked) result.push({ ...picked });
    }
    return result;
  }

  getBoss(bossId, mapData = this.currentMap) {
    const direct = this.bosses.find((b) => b.id === bossId);
    if (direct) return direct;
    if (mapData) {
      const byZone = this.bosses.find((b) => matchesZone(b.zone_id, mapData));
      if (byZone) return byZone;
    }
    return this.bosses[0];
  }
}
