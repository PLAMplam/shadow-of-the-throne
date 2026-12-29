/**
 * Equipment, Stat Calculation & Save/Load helpers
 * เชื่อม weapons, armors, accessories, relics จาก data/items.json
 * เข้ากับตัวละครทั้ง 10 ตัวและคำนวณสเตตัสจริงสำหรับ BattleEngine / BattleSystem
 */

export const EQUIP_SLOTS = [
  { key: "weapon", label: "อาวุธ" },
  { key: "armor", label: "ชุดเกราะ" },
  { key: "accessory", label: "เครื่องประดับ" }
];

export const SAVE_KEY = "sott_save_v1";

export function getEquippableItems(member, items, slot) {
  return items.filter((it) => {
    if (it.type !== slot || (it.qty ?? 0) <= 0) return false;
    if (slot === "weapon" && it.owner && it.owner !== member.id) return false;
    return true;
  });
}

export function findItemById(items, id) {
  if (!id) return null;
  return items.find((it) => it.id === id) || null;
}

/**
 * คำนวณสเตตัสจริงเมื่อสวมใส่อุปกรณ์และเรลิกทั้งหมด
 */
export function computeEffectiveStats(member, items, equippedOverride = null) {
  const base = member.base_stats || member.base || { hp: 100, mp: 30, atk: 12, def: 10, mag: 10, spd: 10 };
  const lvOffset = Math.max(0, (member.level || 1) - 1);
  const g = member.growth || { hp: 15, mp: 4, atk: 2, def: 2, mag: 2, spd: 1 };

  let maxHp = Math.round(base.hp + g.hp * lvOffset);
  let maxMp = Math.round(base.mp + g.mp * lvOffset);
  let atk = Math.round(base.atk + g.atk * lvOffset);
  let def = Math.round(base.def + g.def * lvOffset);
  let mag = Math.round(base.mag + g.mag * lvOffset);
  let spd = Number((base.spd + g.spd * lvOffset).toFixed(1));
  let magDef = Math.round(def * 0.6);

  const elementResist = {};
  let rageGainMult = 1.0;
  let atbStartBonus = 0;

  const eq = equippedOverride || member.equipped || {};

  // Weapon
  const weapon = findItemById(items, eq.weapon);
  if (weapon) {
    atk += weapon.atk || 0;
    def += weapon.def || 0;
    mag += weapon.mag || 0;
    maxMp += weapon.mp || 0;
    spd = Number((spd + (weapon.spd || 0)).toFixed(1));
  }

  // Armor
  const armor = findItemById(items, eq.armor);
  if (armor) {
    def += armor.def || 0;
    magDef += armor.mag_def || 0;
    maxMp += armor.mp_bonus || 0;
    spd = Number((spd + (armor.spd_bonus || 0)).toFixed(1));
    if (armor.element_resist) {
      elementResist[armor.element_resist] = Math.max(elementResist[armor.element_resist] || 0, 0.35);
    }
  }

  // Accessory
  const acc = findItemById(items, eq.accessory);
  if (acc?.effect) {
    if (acc.effect === "atk_up_15") atk += 15;
    else if (acc.effect === "mag_up_15") mag += 15;
    else if (acc.effect === "spd_up_12") spd = Number((spd + 12).toFixed(1));
    else if (acc.effect === "fire_resist_50pct") {
      elementResist.fire = Math.max(elementResist.fire || 0, 0.5);
    } else if (acc.effect === "rage_gain_up_30pct") {
      rageGainMult *= 1.3;
    } else if (acc.effect === "all_stats_up_10") {
      atk += 10;
      def += 10;
      mag += 10;
      spd = Number((spd + 10).toFixed(1));
    }
  }

  // Owned Relics (party-wide passive)
  for (const it of items) {
    if (it.type !== "relic" || !it.owned) continue;
    if (it.effect === "infernus_def_up_30pct" && member.id === "infernus") {
      def = Math.round(def * 1.3);
    } else if (it.effect === "atb_start_50pct") {
      atbStartBonus = Math.max(atbStartBonus, 50);
    }
  }

  return {
    maxHp,
    maxMp,
    atk,
    def,
    mag,
    spd,
    magDef,
    elementResist,
    rageGainMult,
    atbStartBonus
  };
}

/**
 * ปรับค่าสเตตัสจริงลงใน object ตัวละคร (รักษาสัดส่วน HP/MP เดิมไม่ให้เกิน max)
 */
export function applyEffectiveStats(member, items) {
  const s = computeEffectiveStats(member, items);
  member.maxHp = s.maxHp;
  member.maxMp = s.maxMp;
  member.hp = Math.min(member.hp ?? s.maxHp, s.maxHp);
  member.mp = Math.min(member.mp ?? s.maxMp, s.maxMp);
  member.atk = s.atk;
  member.def = s.def;
  member.mag = s.mag;
  member.spd = s.spd;
  member.magDef = s.magDef;
  member.element_resist = s.elementResist;
  member.rage_gain_mult = s.rageGainMult;
  member.atb_start_bonus = s.atbStartBonus;
  return s;
}

/**
 * เปรียบเทียบส่วนต่างสเตตัส (+/-) เมื่อเปลี่ยนอุปกรณ์ในช่องที่เลือก
 */
export function previewEquipDiff(member, items, slot, candidateId) {
  const cur = computeEffectiveStats(member, items);
  const nextEq = { ...(member.equipped || {}), [slot]: candidateId || null };
  const nxt = computeEffectiveStats(member, items, nextEq);
  return {
    atk: nxt.atk - cur.atk,
    def: nxt.def - cur.def,
    mag: nxt.mag - cur.mag,
    spd: Number((nxt.spd - cur.spd).toFixed(1)),
    maxMp: nxt.maxMp - cur.maxMp
  };
}

export function formatDiffTag(diff) {
  const parts = [];
  for (const [k, label] of [["atk", "ATK"], ["def", "DEF"], ["mag", "MAG"], ["spd", "SPD"], ["maxMp", "MP"]]) {
    const v = diff[k];
    if (!v) continue;
    const sign = v > 0 ? "+" : "";
    const color = v > 0 ? "#5eeea0" : "#ff7d88";
    parts.push(`<span style="color:${color};font-weight:600">${label} ${sign}${v}</span>`);
  }
  return parts.length ? parts.join(" • ") : `<span class="muted">ไม่เปลี่ยนแปลง</span>`;
}

export function equipItem(member, items, slot, itemId) {
  if (!member.equipped) member.equipped = { weapon: null, armor: null, accessory: null };
  if (itemId) {
    const it = findItemById(items, itemId);
    if (!it) return { ok: false, reason: "ไม่พบอุปกรณ์" };
    if (slot === "weapon" && it.owner && it.owner !== member.id) {
      return { ok: false, reason: `อาวุธนี้สำหรับ ${it.owner} เท่านั้น` };
    }
    member.equipped[slot] = itemId;
  } else {
    member.equipped[slot] = null;
  }
  applyEffectiveStats(member, items);
  return { ok: true };
}

/* -------------------------------------------------------
 * Save / Load via localStorage
 * ----------------------------------------------------- */
export function hasSaveData() {
  try {
    return Boolean(localStorage.getItem(SAVE_KEY));
  } catch {
    return false;
  }
}

export function saveGameState(state) {
  try {
    const payload = {
      version: 1,
      savedAt: new Date().toISOString(),
      gold: state.gold,
      level: state.level,
      exp: state.exp,
      zone_id: state.zone,
      time_of_day: state.timeOfDay,
      activePartyIds: [...state.activePartyIds],
      unlockedModes: state.unlockedModes ? [...state.unlockedModes] : [],
      unlocked_party: state.partyRoster.filter((p) => p.unlocked !== false).map((p) => p.id),
      party: state.partyRoster.map((p) => ({
        id: p.id,
        level: p.level,
        hp: p.hp,
        mp: p.mp,
        rage: p.rage ?? p.lb ?? 50,
        canUseLimitBreak: Boolean(p.canUseLimitBreak),
        equipped: { ...(p.equipped || { weapon: null, armor: null, accessory: null }) },
        unlocked: p.unlocked !== false
      })),
      inventory: state.items.map((it) => ({
        id: it.id,
        qty: it.qty ?? 0,
        owned: Boolean(it.owned)
      })),
      quests: state.quests
    };
    localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
    return { ok: true, savedAt: payload.savedAt };
  } catch (err) {
    return { ok: false, reason: err?.message || "save_failed" };
  }
}

export function loadGameState() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
