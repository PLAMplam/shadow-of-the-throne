import { MapLoader } from "./map_loader.js";
import { BattleSystem, getUnitSpritePath, loadSprite } from "./battle.js";
import { UIController } from "./ui.js";
import { audio } from "./audio.js";
import { NpcSystem } from "./npc_system.js";
import {
  EQUIP_SLOTS,
  getEquippableItems,
  findItemById,
  applyEffectiveStats,
  previewEquipDiff,
  formatDiffTag,
  equipItem,
  hasSaveData,
  saveGameState,
  loadGameState
} from "./equipment.js";

const canvas = document.getElementById("game-canvas");
const ctx = canvas.getContext("2d");
const ui = new UIController();

const state = {
  mode: "TITLE", // TITLE | CUTSCENE | EXPLORE | BATTLE
  gold: 200,
  level: 1,
  exp: 0,
  zone: 1,
  timeOfDay: "day", // day | night
  partyRoster: [],
  // Start Acts 1-3 without Infernus; Backline Guardian unlocks in Act 4 before Malcor
  activePartyIds: ["hero", "elena", "seth"],
  skills: [],
  items: [],
  quests: [],
  enemiesDb: null,
  mapLoader: null,
  battle: null,
  player: { x: 2, y: 5, moveCooldown: 0, stepsSinceEncounter: 0 },
  cutscene: { lines: [], idx: 0, act: "", onDone: null },
  keys: new Set(),
  lastTime: 0,
  time: 0
};

const PARTY_COLORS = {
  hero: "#d4af6a",
  seth: "#a78bfa",
  elena: "#f9a8d4",
  bark: "#b45309",
  luna: "#4ade80",
  raven: "#38bdf8",
  vera: "#60a5fa",
  infernus: "#f97316",
  vaelis: "#c084fc",
  aura_0: "#facc15"
};

function buildMemberRuntime(p) {
  const stats = p.base_stats || p.base;
  const row = p.default_row || p.position || "front";
  const isGuardian = row === "guardian_back" || row === "back_dragon";
  return {
    ...p,
    position: isGuardian ? "back_dragon" : row,
    lockedBackline: Boolean(p.locked_row || p.lockedBackline),
    color: p.color || PARTY_COLORS[p.id] || "#d4af6a",
    tier: p.type || p.tier || "primary",
    unlocked: p.type !== "secret" && p.id !== "infernus",
    equipped: { weapon: p.id === "hero" ? "wp_squire_sword" : null, armor: null, accessory: null },
    level: state.level,
    maxHp: stats.hp,
    hp: stats.hp,
    maxMp: stats.mp,
    mp: stats.mp,
    atk: stats.atk,
    def: stats.def,
    mag: stats.mag,
    spd: stats.spd
  };
}

function getActiveParty() {
  return state.activePartyIds
    .map((id) => state.partyRoster.find((p) => p.id === id))
    .filter(Boolean);
}

function refreshHud() {
  if (!state.mapLoader?.currentMap) return;
  const clock = state.npcSystem ? state.npcSystem.getClockText() : "";
  ui.updateHud(state.mapLoader.currentMap.name, state.mapLoader.currentMap.act, state.gold, state.timeOfDay, clock);
}

function toggleTimeOfDay() {
  state.timeOfDay = state.timeOfDay === "day" ? "night" : "day";
  if (state.npcSystem) state.npcSystem.syncToTimeOfDay(state.timeOfDay);
  refreshHud();
  audio.playSfx("menu_move");
  if (state.mode === "EXPLORE") {
    audio.playBgm("explore", { isNight: state.timeOfDay === "night" });
  }
  ui.toast(state.timeOfDay === "night" ? "☾ เปลี่ยนเป็นเวลากลางคืน — มอนสเตอร์กลางคืนปรากฏตัว!" : "☀ เปลี่ยนเป็นเวลากลางวัน");
}

async function init() {
  try {
    const [partyJson, enemiesDb, skills, items, quests, lbJson, ultJson] = await Promise.all([
      fetch("data/party.json").then((r) => r.json()),
      fetch("data/enemies.json?v=2").then((r) => r.json()),
      fetch("data/skills.json").then((r) => r.json()),
      fetch("data/items.json?v=2").then((r) => r.json()),
      fetch("data/quests.json").then((r) => r.json()),
      fetch("data/limit_breaks.json").then((r) => r.json()),
      fetch("data/enrage_ultimates.json").then((r) => r.json())
    ]);

    const partyList = Array.isArray(partyJson) ? partyJson : (partyJson.party || []);
    state.partyRoster = partyList.map(buildMemberRuntime);
    state.enemiesDb = enemiesDb;
    state.npcSystem = new NpcSystem();
    state.npcSystem.load("./data/npc_schedules.json");

    // Normalize skills.json (supports both array and { skills, limit_breaks, dual_techs, triple_techs })
    const rawSkills = Array.isArray(skills) ? skills : (skills.skills || []);
    const rawDuals = Array.isArray(skills) ? [] : (skills.dual_techs || []);
    const rawTriples = Array.isArray(skills) ? [] : (skills.triple_techs || []);
    const mapSkillEffect = (s) => {
      const e = s.effect;
      if (e === "guaranteed_escape_non_boss") return "safe_flee";
      if (e === "wingShelter_2turns" || e === "def_up_and_cover" || e === "def_up_all_2turns" || e === "shield_30pct_2turns") return "wing_shield";
      if (e === "atk_up_and_haste" || e === "atk_up_3turns" || e === "atk_up_2turns" || e === "atk_spd_up_3turns") return "roar_haste";
      if (e === "cleanse_all_debuffs" || s.type === "heal_cleanse" || s.type === "cleanse") return "warmth_heal_cleanse";
      if (s.type === "heal" || s.type === "buff_heal") return "heal_all";
      return e;
    };
    const normSkills = rawSkills.map((s) => ({
      ...s,
      name: s.name || s.name_th || s.id,
      effect: mapSkillEffect(s),
      heal: s.heal ?? (s.power ? Math.round(s.power * 55) : 60)
    }));
    const normDuals = rawDuals.map((t) => ({
      ...t,
      name: t.name || t.name_th || t.id,
      type: "dual_tech",
      actors: t.actors || t.members || [],
      mp: t.mp ?? t.mp_each ?? 20,
      effect: t.effect === "heal_80pct_and_revive" ? "heal_all" : t.effect,
      heal: t.heal ?? 140
    }));
    const normTriples = rawTriples.map((t) => ({
      ...t,
      name: t.name || t.name_th || t.id,
      type: "triple_tech",
      actors: t.actors || t.members || [],
      mp: t.mp ?? t.mp_each ?? 35,
      heal: t.heal ?? 180
    }));
    state.skills = [...normSkills, ...normDuals, ...normTriples];

    // Merge limit_breaks from skills.json and limit_breaks.json
    const mergedLimitBreaks = { ...(lbJson.limit_break || {}) };
    if (!Array.isArray(skills) && Array.isArray(skills.limit_breaks)) {
      for (const lb of skills.limit_breaks) {
        if (!lb.owner) continue;
        mergedLimitBreaks[lb.owner] = {
          ...mergedLimitBreaks[lb.owner],
          ...lb,
          type: (lb.effect === "full_heal_cleanse_shield50" || lb.effect === "full_heal_revive_all") ? "party_support"
            : (lb.target === "single_enemy" ? "damage_single" : "damage_all"),
          power_multiplier: lb.power_multiplier ?? lb.power ?? 4.0
        };
      }
    }

    // Normalize items.json (supports both array and { consumables, weapons, relics })
    if (Array.isArray(items)) {
      state.items = items;
    } else {
      const startQty = { potion: 6, hi_potion: 3, elixir: 2, ether: 4, antidote: 4, phoenix_feather: 2, rage_tonic: 2 };
      const consumables = (items.consumables || []).map((it) => ({
        ...it,
        name: it.name || it.name_th || it.id,
        type: "consumable",
        qty: it.qty ?? startQty[it.id] ?? 1,
        desc: it.desc || `${it.effect}${it.value ? ` (${it.value})` : ""} • ${it.price}G`
      }));
      const weapons = (items.weapons || []).map((w) => ({
        ...w,
        name: w.name || w.name_th || w.id,
        type: "weapon",
        qty: w.qty ?? 1,
        desc: w.desc || `อาวุธสำหรับ ${w.owner || "ทุกคน"}${w.atk ? ` • ATK +${w.atk}` : ""}${w.mag ? ` • MAG +${w.mag}` : ""}${w.def ? ` • DEF +${w.def}` : ""}${w.mp ? ` • MP +${w.mp}` : ""}${w.spd ? ` • SPD +${w.spd}` : ""}`
      }));
      const armors = (items.armors || []).map((a) => ({
        ...a,
        name: a.name || a.name_th || a.id,
        type: "armor",
        qty: a.qty ?? 1,
        desc: a.desc || `DEF +${a.def ?? 0} • MDEF +${a.mag_def ?? 0}${a.mp_bonus ? ` • MP +${a.mp_bonus}` : ""}${a.spd_bonus ? ` • SPD +${a.spd_bonus}` : ""}${a.element_resist ? ` • ต้าน ${a.element_resist}` : ""} • ${a.price}G`
      }));
      const accessories = (items.accessories || []).map((acc) => ({
        ...acc,
        name: acc.name || acc.name_th || acc.id,
        type: "accessory",
        qty: acc.qty ?? 1,
        desc: acc.desc || `${acc.effect} • ${acc.price}G`
      }));
      const relics = (items.relics || []).map((r) => ({
        ...r,
        name: r.name || r.name_th || r.id,
        type: "relic",
        qty: r.qty ?? 1,
        desc: r.note || r.effect || ""
      }));
      state.items = [...consumables, ...weapons, ...armors, ...accessories, ...relics];
    }
    state.quests = quests;
    for (const m of state.partyRoster) {
      applyEffectiveStats(m, state.items);
      m.hp = m.maxHp;
      m.mp = m.maxMp;
    }
    state.mapLoader = new MapLoader(enemiesDb);

    await state.mapLoader.loadZone(1);
    const sp = state.mapLoader.currentMap.spawn;
    state.player.x = sp.x;
    state.player.y = sp.y;

    state.battle = new BattleSystem({
      skills: state.skills,
      items: state.items,
      limitBreaks: mergedLimitBreaks,
      enrageUltimates: ultJson.enrage_ultimate || {},
      onBanner: (t) => ui.setBanner(t),
      onEnd: handleBattleEnd
    });

    bindEvents();
    const btnContinue = document.getElementById("btn-continue");
    if (btnContinue) btnContinue.classList.toggle("hidden", !hasSaveData());
    ui.setMode("TITLE");
    refreshHud();

    requestAnimationFrame(loop);
  } catch (err) {
    console.error(err);
    ui.toast("ไม่สามารถโหลดข้อมูลเกมได้ (กรุณารันผ่าน HTTP server)");
  }
}

function resolveBattleEnemyById(id) {
  const fromBoss = state.mapLoader.bosses.find((b) => b.id === id);
  if (fromBoss) return { ...fromBoss };
  const fromCommon = state.mapLoader.enemies.find((e) => e.id === id);
  if (fromCommon) return { ...fromCommon };
  // Fallbacks for cutscene enemies not yet added to enemies.json
  const fallbacks = {
    captain_of_the_guard: {
      id: "captain_of_the_guard",
      name: "กัปตันองครักษ์ (Captain of the Guard)",
      category: "boss",
      enemy_tier: "midboss",
      hp: 420, maxHp: 420, atk: 24, def: 12, mag: 10, spd: 12, exp: 180, gold: 150, color: "#f59e0b"
    },
    royal_foot_soldier: {
      id: "royal_foot_soldier",
      name: "ทหารราบหลวง (Royal Foot Soldier)",
      category: "enemy",
      enemy_tier: "common",
      hp: 110, maxHp: 110, atk: 14, def: 6, mag: 4, spd: 10, exp: 40, gold: 28, color: "#94a3b8"
    },
    infernus_bound: {
      id: "infernus_bound",
      name: "อินเฟอร์นัสผู้ถูกจองจำ (Bound Infernus)",
      category: "boss",
      enemy_tier: "storyboss",
      hp: 6800, maxHp: 6800, atk: 62, def: 42, mag: 58, spd: 20, exp: 1800, gold: 1600, color: "#f97316",
      weakness: ["ice"], absorb: ["fire"],
      enrage_ultimate: {
        id: "ult_chained_inferno",
        name_th: "เพลิงพิโรธปลดตรวน",
        warning_text: "โซ่ตรวนอาคมกำลังร้อนแดง... เปลวไฟของอินเฟอร์นัสกำลังปะทุ!",
        charge_turns: 1,
        power_multiplier: 2.8,
        target: "all_party"
      }
    }
  };
  return fallbacks[id]
    ? { ...fallbacks[id] }
    : { id, name: id, category: "enemy", enemy_tier: "common", hp: 100, maxHp: 100, atk: 14, def: 6, mag: 6, spd: 10, exp: 30, gold: 20, color: "#94a3b8" };
}

async function playCutscene(file, onDone = null) {
  const res = await fetch(file);
  const data = await res.json();
  let lines = [];
  let startBattleEvent = null;
  let openZoneEvent = null;
  const unlockPartyIds = [];
  const grantRelicIds = [];
  const unlockModes = [];
  let creditsEvent = null;
  if (Array.isArray(data.events)) {
    for (const ev of data.events) {
      if (ev.type === "dialog") {
        lines.push({ speaker: ev.name_th || ev.speaker, text: ev.text, portrait: ev.portrait });
      } else if (ev.type === "start_battle") {
        startBattleEvent = ev;
      } else if (ev.type === "open_zone") {
        openZoneEvent = ev;
      } else if (ev.type === "unlock_party" && ev.character_id) {
        unlockPartyIds.push(ev.character_id);
      } else if (ev.type === "grant_relic" && ev.relic_id) {
        grantRelicIds.push(ev.relic_id);
      } else if (ev.type === "unlock_mode" && ev.mode_id) {
        unlockModes.push(ev.mode_id);
      } else if (ev.type === "show_credits") {
        creditsEvent = ev;
      }
    }
  } else {
    lines = data.lines || [];
  }
  const meta = data.act ? `${data.act} — ${data.title}` : (data.cutscene_id || "Cutscene");
  state.cutscene = { lines, idx: 0, act: meta, startBattleEvent, openZoneEvent, unlockPartyIds, grantRelicIds, unlockModes, creditsEvent, onDone };
  state.mode = "CUTSCENE";
  ui.setMode("CUTSCENE");
  showCurrentLine();
}

function showCurrentLine() {
  const line = state.cutscene.lines[state.cutscene.idx];
  if (!line) return finishCutscene();
  const portraitUrl = line.portrait ? `./${line.portrait.replace(/^\.\//, "")}` : "";
  ui.showDialog(line.speaker, line.text, state.cutscene.act, portraitUrl);
}

async function finishCutscene() {
  const cb = state.cutscene.onDone;
  const battleEv = state.cutscene.startBattleEvent;
  const zoneEv = state.cutscene.openZoneEvent;
  const unlockIds = state.cutscene.unlockPartyIds || [];
  const relicIds = state.cutscene.grantRelicIds || [];
  const modes = state.cutscene.unlockModes || [];
  const creditsEv = state.cutscene.creditsEvent;
  state.cutscene.onDone = null;
  state.cutscene.startBattleEvent = null;
  state.cutscene.openZoneEvent = null;
  state.cutscene.unlockPartyIds = [];
  state.cutscene.grantRelicIds = [];
  state.cutscene.unlockModes = [];
  state.cutscene.creditsEvent = null;
  for (const cid of unlockIds) {
    const member = state.partyRoster.find((p) => p.id === cid);
    if (member) {
      member.unlocked = true;
      if (!state.activePartyIds.includes(cid) && state.activePartyIds.length < 4) {
        state.activePartyIds.push(cid);
      }
      ui.toast(`★ ${member.name_th || member.name} เข้าร่วมปาร์ตี้แล้ว!`);
    }
  }
  for (const rid of relicIds) {
    const relic = state.items.find((it) => it.id === rid);
    if (relic && !relic.owned) {
      relic.owned = true;
      relic.qty = Math.max(1, relic.qty || 0);
      if (rid === "rel_ancient_fang") {
        const inf = state.partyRoster.find((p) => p.id === "infernus");
        if (inf) applyEffectiveStats(inf, state.items);
      }
      ui.toast(`◆ ได้รับเรลิก: ${relic.name_th || relic.name || rid}!`);
    }
  }
  for (const mid of modes) {
    if (!state.unlockedModes) state.unlockedModes = new Set();
    state.unlockedModes.add(mid);
    if (mid === "post_game_spire") {
      ui.toast("★ ปลดล็อก Post-Game: หอคอยบททดสอบ 100 ชั้น (Spire of Trials)!");
    }
  }
  if (creditsEv) {
    state.mode = "EXPLORE";
    ui.setMode("EXPLORE");
    refreshHud();
    const wrap = document.createElement("div");
    wrap.style.cssText = "text-align:center;padding:12px 6px;display:flex;flex-direction:column;gap:12px;align-items:center;";
    wrap.innerHTML = `
      <div style="font-size:12px;letter-spacing:0.22em;color:var(--gold)">FIN • THANK YOU FOR PLAYING</div>
      <div style="font-size:20px;font-weight:700;color:var(--gold-bright)">${creditsEv.title || "Shadow of the Throne & Wings of Flame"}</div>
      <div class="muted">ตำนานของเงาบัลลังก์กับปีกเพลิงจบลงอย่างบริบูรณ์<br>ปลดล็อกโหมด <strong>Post-Game: หอคอยบททดสอบ 100 ชั้น</strong> แล้ว</div>
    `;
    const btnSpire = document.createElement("button");
    btnSpire.className = "btn-primary";
    btnSpire.textContent = "เข้าสู่หอคอยบททดสอบ 100 ชั้น (Zone 6)";
    btnSpire.onclick = async () => {
      state.zone = 6;
      await state.mapLoader.loadZone(6);
      state.player.x = state.mapLoader.currentMap.spawn.x;
      state.player.y = state.mapLoader.currentMap.spawn.y;
      refreshHud();
      ui.closeModal();
    };
    wrap.appendChild(btnSpire);
    ui.openModal("End Credits", wrap);
    if (cb) cb();
    return;
  }
  if (battleEv && Array.isArray(battleEv.enemies) && battleEv.enemies.length) {
    state.pendingVictoryCutscene = battleEv.on_victory || null;
    const enemyList = battleEv.enemies.map(resolveBattleEnemyById);
    const isBoss = battleEv.can_escape === false;
    startBattle(enemyList, isBoss);
    return;
  }
  if (zoneEv?.zone_id) {
    const zones = await state.mapLoader.listZones();
    const target = zones.find((z) => z.id === zoneEv.zone_id);
    if (target && target.zone_id !== state.zone) {
      state.zone = target.zone_id;
      await state.mapLoader.loadZone(target.zone_id);
      state.player.x = state.mapLoader.currentMap.spawn.x;
      state.player.y = state.mapLoader.currentMap.spawn.y;
    }
  }
  state.mode = "EXPLORE";
  ui.setMode("EXPLORE");
  refreshHud();
  if (cb) cb();
}

function startBattle(enemyList, isBoss = false) {
  if (!enemyList.length) return;
  state.mode = "BATTLE";
  ui.setMode("BATTLE");
  state.battle.start(getActiveParty(), enemyList, isBoss);
}

function handleBattleEnd(outcome) {
  for (const bp of outcome.party) {
    const r = state.partyRoster.find((x) => x.id === bp.id);
    if (r) {
      r.hp = Math.max(1, bp.hp);
      r.mp = bp.mp;
      r.lb = bp.lb ?? 50;
    }
  }

  if (outcome.result === "win") {
    if (!state.defeatedBossIds) state.defeatedBossIds = new Set();
    for (const be of (state.battle?.enemies || [])) {
      if (be?.id) state.defeatedBossIds.add(be.id);
    }
    state.gold += outcome.gold;
    state.exp += outcome.exp;
    let levelsGained = 0;
    let nextReq = Math.round(100 * (state.level ** 1.35));
    while (state.exp >= nextReq && levelsGained < 20) {
      state.exp -= nextReq;
      state.level += 1;
      levelsGained += 1;
      nextReq = Math.round(100 * (state.level ** 1.35));
    }
    if (levelsGained > 0) {
      for (const m of state.partyRoster) {
        m.level = state.level;
        applyEffectiveStats(m, state.items);
        m.hp = m.maxHp;
        m.mp = m.maxMp;
      }
      ui.toast(`เลเวลอัป! Lv.${state.level} ทั้งปาร์ตี้! (+${levelsGained} Lv)`);
    } else {
      ui.toast(`ชนะ! +${outcome.exp} EXP, +${outcome.gold}G`);
    }
    if (outcome.isBoss) ui.toast("พิชิตบอสประจำโซนสำเร็จ!");
    if (state.pendingVictoryCutscene) {
      const nextId = state.pendingVictoryCutscene;
      state.pendingVictoryCutscene = null;
      fetch(`cutscenes/${nextId}.json`)
        .then((res) => (res.ok ? playCutscene(`cutscenes/${nextId}.json`) : null))
        .catch(() => null);
      state.player.stepsSinceEncounter = 0;
      refreshHud();
      return;
    }
  } else if (outcome.result === "flee") {
    state.pendingVictoryCutscene = null;
    ui.toast("หลบหนีจากการต่อสู้ได้สำเร็จ");
  } else if (outcome.result === "lose") {
    state.pendingVictoryCutscene = null;
    for (const m of state.partyRoster) {
      m.hp = m.maxHp;
      m.mp = m.maxMp;
    }
    ui.toast("ปาร์ตี้พ่ายแพ้ — ฟื้นฟูพลังที่จุดพักล่าสุด");
  }

  state.player.stepsSinceEncounter = 0;
  state.mode = "EXPLORE";
  ui.setMode("EXPLORE");
  audio.playBgm("explore", { isNight: state.timeOfDay === "night" });
  refreshHud();
}

function tryMove(dx, dy) {
  const map = state.mapLoader.currentMap;
  if (!map) return;
  const nx = state.player.x + dx;
  const ny = state.player.y + dy;
  if (nx < 0 || ny < 0 || nx >= map.cols || ny >= map.rows) return;
  if (map.grid[ny][nx] === 1) return;

  state.player.x = nx;
  state.player.y = ny;
  state.player.moveCooldown = 0.14;
  state.player.stepsSinceEncounter += 1;

  const npc = map.npcs?.find((n) => n.x === nx && n.y === ny);
  if (npc) {
    if (npc.type === "cutscene") return playCutscene(npc.actFile);
    if (npc.type === "boss") {
      const boss = state.mapLoader.getBoss(npc.bossId, map);
      return startBattle([{ ...boss }], true);
    }
  }

  if (state.player.stepsSinceEncounter >= 5 && Math.random() < 0.24) {
    startBattle(state.mapLoader.rollEncounter(map, state.timeOfDay), false);
  }
}

function interactHere() {
  const map = state.mapLoader.currentMap;
  const npc = map.npcs?.find((n) => Math.abs(n.x - state.player.x) + Math.abs(n.y - state.player.y) <= 1);
  if (!npc) return ui.toast("ไม่มีวัตถุหรือ NPC ในระยะใกล้");
  if (npc.type === "cutscene") playCutscene(npc.actFile);
  else if (npc.type === "boss") startBattle([{ ...state.mapLoader.getBoss(npc.bossId, map) }], true);
}

function openInventoryModal() {
  const wrap = document.createElement("div");
  wrap.style.display = "flex";
  wrap.style.flexDirection = "column";
  wrap.style.gap = "8px";
  for (const it of state.items) {
    const row = document.createElement("div");
    row.className = "list-item";
    row.innerHTML = `<div><strong>${it.name}</strong> <span class="badge">${it.type}</span><div class="desc">${it.desc}</div></div><div style="display:flex;align-items:center;gap:8px"><span class="muted">x${it.qty}</span></div>`;
    if (it.type === "consumable" && it.qty > 0) {
      const btn = document.createElement("button");
      btn.className = "small";
      btn.textContent = "ใช้";
      btn.onclick = () => {
        it.qty -= 1;
        for (const p of getActiveParty()) {
          if (it.effect === "heal_hp" || it.effect === "heal_party") p.hp = Math.min(p.maxHp, p.hp + it.value);
          else if (it.effect === "heal_mp") p.mp = Math.min(p.maxMp, p.mp + it.value);
        }
        ui.toast(`ใช้ ${it.name} แล้ว`);
        openInventoryModal();
      };
      row.lastElementChild.appendChild(btn);
    }
    wrap.appendChild(row);
  }
  ui.openModal("คลังไอเทม & อุปกรณ์", wrap);
}

const READY_PORTRAIT_IDS = new Set(["hero", "elena", "seth", "bark", "luna", "raven", "vera", "infernus", "vaelis", "aura_0"]);

function createPortraitBadge(p) {
  const box = document.createElement("div");
  box.className = "party-portrait";
  const useLate = state.level >= 25 || (p.id === "infernus" && state.level >= 15);
  const initials = (p.name || p.id).slice(0, 2).toUpperCase();

  const showPlaceholder = () => {
    box.innerHTML = "";
    box.classList.add("is-placeholder");
    const init = document.createElement("span");
    init.className = "party-placeholder-init";
    init.textContent = initials;
    const tag = document.createElement("span");
    tag.className = "party-placeholder-tag";
    tag.textContent = "รอสไปรต์";
    box.appendChild(init);
    box.appendChild(tag);
  };

  if (!READY_PORTRAIT_IDS.has(p.id)) {
    showPlaceholder();
    return box;
  }

  const src = getUnitSpritePath(p, useLate);
  if (!src) {
    showPlaceholder();
    return box;
  }

  const img = document.createElement("img");
  img.src = src;
  img.alt = p.name;
  img.onerror = showPlaceholder;
  box.appendChild(img);
  return box;
}

function openPartyModal() {
  const wrap = document.createElement("div");
  wrap.className = "party-modal-wrap";

  const getFrontIds = () =>
    state.activePartyIds.filter((id) => {
      const m = state.partyRoster.find((x) => x.id === id);
      return m && m.position !== "back_dragon";
    });

  const getBackIds = () =>
    state.activePartyIds.filter((id) => {
      const m = state.partyRoster.find((x) => x.id === id);
      return m && m.position === "back_dragon";
    });

  const frontIds = getFrontIds();
  const backIds = getBackIds();

  const summary = document.createElement("div");
  summary.className = "party-summary";
  summary.innerHTML = `
    <span>แนวหน้า: <strong>${frontIds.length}/3</strong></span>
    <span>แนวหลัง (Backline Guardian): <strong>${backIds.length}/1</strong></span>
    <span class="muted">รวม ${state.activePartyIds.length}/4 คน</span>
  `;
  wrap.appendChild(summary);

  const buildCard = (p, isActive) => {
    const isDragon = p.position === "back_dragon";
    const card = document.createElement("div");
    card.className = `party-card${isActive ? " is-active" : ""}${!p.unlocked ? " is-locked" : ""}`;
    card.appendChild(createPortraitBadge(p));

    const meta = document.createElement("div");
    meta.className = "party-meta";
    const roleTag = isDragon ? "Backline Guardian" : "Frontline";
    meta.innerHTML = `
      <div class="party-name-row">
        <strong>${p.name}</strong>
        <span class="badge ${isDragon ? "dragon" : ""}">${roleTag}</span>
        <span class="badge">${p.tier}</span>
      </div>
      <div class="desc">${p.role} • Lv.${p.level} • HP ${p.hp}/${p.maxHp} • MP ${p.mp}/${p.maxMp}</div>
    `;
    card.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "party-actions";

    if (isActive && !isDragon) {
      const fIdx = frontIds.indexOf(p.id);
      const upBtn = document.createElement("button");
      upBtn.className = "small btn-ghost";
      upBtn.textContent = "▲";
      upBtn.title = "เลื่อนขึ้น";
      upBtn.disabled = fIdx <= 0;
      upBtn.onclick = () => {
        const targetId = frontIds[fIdx - 1];
        const a = state.activePartyIds.indexOf(p.id);
        const b = state.activePartyIds.indexOf(targetId);
        [state.activePartyIds[a], state.activePartyIds[b]] = [state.activePartyIds[b], state.activePartyIds[a]];
        audio.playSfx("menu_move");
        openPartyModal();
      };

      const dnBtn = document.createElement("button");
      dnBtn.className = "small btn-ghost";
      dnBtn.textContent = "▼";
      dnBtn.title = "เลื่อนลง";
      dnBtn.disabled = fIdx < 0 || fIdx >= frontIds.length - 1;
      dnBtn.onclick = () => {
        const targetId = frontIds[fIdx + 1];
        const a = state.activePartyIds.indexOf(p.id);
        const b = state.activePartyIds.indexOf(targetId);
        [state.activePartyIds[a], state.activePartyIds[b]] = [state.activePartyIds[b], state.activePartyIds[a]];
        audio.playSfx("menu_move");
        openPartyModal();
      };

      actions.appendChild(upBtn);
      actions.appendChild(dnBtn);
    }

    const btn = document.createElement("button");
    btn.className = isActive ? "small btn-primary" : "small";
    if (!p.unlocked) {
      btn.textContent = p.id === "infernus" ? "ปลดล็อกใน Act 4" : "ยังไม่ปลดล็อก";
      btn.disabled = true;
    } else if (isActive) {
      btn.textContent = isDragon ? "พักจากแนวหลัง" : "พัก";
    } else {
      btn.textContent = isDragon ? "นำเข้าแนวหลัง" : "นำเข้าทีม";
    }

    btn.onclick = () => {
      if (!p.unlocked) return;
      const curFront = getFrontIds();
      const curBack = getBackIds();
      if (isActive) {
        if (!isDragon && curFront.length <= 1) {
          audio.playSfx("menu_cancel");
          return ui.toast("ต้องมีสมาชิกแนวหน้าอย่างน้อย 1 คน");
        }
        state.activePartyIds = state.activePartyIds.filter((id) => id !== p.id);
        audio.playSfx("menu_cancel");
      } else {
        if (isDragon) {
          if (curBack.length >= 1) {
            audio.playSfx("menu_cancel");
            return ui.toast("ช่อง Backline Guardian ใส่ได้สูงสุด 1 ตัว");
          }
        } else {
          if (curFront.length >= 3) {
            audio.playSfx("menu_cancel");
            return ui.toast("แนวหน้าจัดได้สูงสุด 3 คน (พักสมาชิกเดิมก่อน)");
          }
        }
        if (state.activePartyIds.length >= 4) {
          audio.playSfx("menu_cancel");
          return ui.toast("จัดทีมได้สูงสุด 4 คน (หน้า 3 / หลัง 1)");
        }
        state.activePartyIds.push(p.id);
        audio.playSfx("menu_confirm");
      }
      openPartyModal();
    };

    actions.appendChild(btn);
    card.appendChild(actions);
    return card;
  };

  const activeTitle = document.createElement("div");
  activeTitle.className = "party-section-title";
  activeTitle.textContent = "ทีมลงสู้ปัจจุบัน (Active Squad)";
  wrap.appendChild(activeTitle);

  const activeList = document.createElement("div");
  activeList.className = "party-list";
  const orderedActive = state.activePartyIds
    .map((id) => state.partyRoster.find((p) => p.id === id))
    .filter(Boolean);
  for (const p of orderedActive) activeList.appendChild(buildCard(p, true));
  wrap.appendChild(activeList);

  const benchTitle = document.createElement("div");
  benchTitle.className = "party-section-title";
  benchTitle.textContent = "ตัวสำรอง & สมาชิกลับ (Bench / Roster)";
  wrap.appendChild(benchTitle);

  const benchList = document.createElement("div");
  benchList.className = "party-list";
  for (const p of state.partyRoster) {
    if (!state.activePartyIds.includes(p.id)) {
      benchList.appendChild(buildCard(p, false));
    }
  }
  wrap.appendChild(benchList);

  ui.openModal("จัดทัพปาร์ตี้ (หน้า 3 / หลัง 1 — Infernus Backline Guardian)", wrap);
}

function getQuestStatus(category, q) {
  if (!state.defeatedBossIds) state.defeatedBossIds = new Set();
  const currentMap = state.mapLoader?.currentMap;
  const rawAct = currentMap?.act;
  const actMatch = typeof rawAct === "string" ? rawAct.match(/(\d+)/) : null;
  const currentAct = typeof rawAct === "number"
    ? rawAct
    : (rawAct === "Post-Game" ? 5 : (actMatch ? Number(actMatch[1]) : 1));
  const currentZone = currentMap?.id || "";
  const isNight = state.timeOfDay === "night";
  const postGameUnlocked = Boolean(state.unlockedModes?.has?.("post_game_spire"));

  if (category === "main") {
    if (q.act < currentAct || (q.act === 4 && postGameUnlocked)) return { key: "done", label: "สำเร็จ" };
    if (q.act === currentAct) return { key: "active", label: "กำลังทำ" };
    return { key: "todo", label: "ยังไม่เริ่ม" };
  }

  if (category === "character" || category === "bounty") {
    if (q.boss_id && state.defeatedBossIds.has(q.boss_id)) return { key: "done", label: "สำเร็จ" };
    const nightReady = q.time_condition !== "night_only" || isNight;
    if (q.zone_id === currentZone && nightReady) return { key: "active", label: "กำลังทำ" };
    if (q.time_condition === "night_only" && isNight) return { key: "active", label: "กำลังทำ" };
    return { key: "todo", label: "ยังไม่เริ่ม" };
  }

  if (category === "post") {
    if (q.boss_id && state.defeatedBossIds.has(q.boss_id)) return { key: "done", label: "สำเร็จ" };
    if (postGameUnlocked) return { key: "active", label: "กำลังทำ" };
    return { key: "todo", label: "ยังไม่เริ่ม" };
  }

  return { key: "todo", label: "ยังไม่เริ่ม" };
}

function renderQuestRewardChips(q, category) {
  const chips = [];
  if (category === "bounty" && q.reward_gold) {
    chips.push(`${q.reward_gold.toLocaleString()}G`);
  }
  const r = q.rewards || {};
  if (r.gold) chips.push(`${r.gold.toLocaleString()}G`);
  if (r.exp) chips.push(`+${r.exp.toLocaleString()} EXP`);
  if (Array.isArray(r.items)) chips.push(...r.items.map((id) => `ไอเทม: ${id}`));
  if (r.item) chips.push(`ไอเทม: ${r.item}`);
  if (r.weapon) chips.push(`อาวุธ: ${r.weapon}`);
  if (r.skill) chips.push(`สกิล: ${r.skill}`);
  if (r.relic) chips.push(`Relic: ${r.relic}`);
  if (r.unlock_party) chips.push(`ปลดล็อก: ${r.unlock_party}`);
  if (r.unlock_mode) chips.push(`โหมด: ${r.unlock_mode}`);
  if (r.title) chips.push(`ฉายา: ${r.title}`);
  if (r.unlock_secret) chips.push(`คำใบ้: ${r.unlock_secret}`);
  if (!chips.length) return "";
  return `<div class="quest-rewards">${chips.map((c) => `<span class="badge">${c}</span>`).join("")}</div>`;
}

function openQuestsModal(initialTab = null) {
  const wrap = document.createElement("div");
  wrap.className = "quest-modal-wrap";

  if (initialTab) state.activeQuestTab = initialTab;
  if (!state.activeQuestTab) state.activeQuestTab = "main";

  const addBossChallenge = (parent, bossId, label = "ท้าสู้บอส") => {
    if (!bossId) return;
    const boss = state.mapLoader.getBoss(bossId);
    if (!boss || boss.id !== bossId) return;
    const btn = document.createElement("button");
    btn.className = "small btn-accent";
    btn.textContent = label;
    btn.onclick = () => {
      ui.closeModal();
      startBattle([{ ...boss }], true);
    };
    parent.appendChild(btn);
  };

  if (Array.isArray(state.quests)) {
    for (const q of state.quests) {
      const row = document.createElement("div");
      row.className = "quest-card";
      row.innerHTML = `<div class="quest-main"><strong>${q.title}</strong> <span class="badge">${q.type}</span><div class="desc">${q.desc}</div></div><div class="quest-side"><div class="badge">${q.status}</div><div class="muted">${q.rewardGold}G</div></div>`;
      wrap.appendChild(row);
    }
    ui.openModal("บันทึกเควส", wrap);
    return;
  }

  const tabs = [
    { key: "main", label: "เควสหลัก", items: state.quests.main_quests || [] },
    { key: "character", label: "เควสส่วนตัว", items: state.quests.character_quests || [] },
    { key: "bounty", label: "Bounty Hunt", items: state.quests.bounty_hunts || [] },
    { key: "post", label: "Post-Game", items: state.quests.post_game || [] }
  ];

  const allStatuses = [];
  for (const t of tabs) {
    for (const q of t.items) allStatuses.push(getQuestStatus(t.key, q).key);
  }
  const doneCount = allStatuses.filter((s) => s === "done").length;
  const activeCount = allStatuses.filter((s) => s === "active").length;

  const summary = document.createElement("div");
  summary.className = "quest-summary";
  summary.innerHTML = `
    <span>ทั้งหมด: <strong>${allStatuses.length}</strong></span>
    <span>กำลังทำ: <strong class="qs-active">${activeCount}</strong></span>
    <span>สำเร็จ: <strong class="qs-done">${doneCount}</strong></span>
    <span class="muted">โซนปัจจุบัน: ${state.mapLoader?.currentMap?.id || "-"} (${state.timeOfDay === "night" ? "☾ กลางคืน" : "☀ กลางวัน"})</span>
  `;
  wrap.appendChild(summary);

  const tabBar = document.createElement("div");
  tabBar.className = "quest-tabs";
  for (const t of tabs) {
    const b = document.createElement("button");
    b.className = `quest-tab${state.activeQuestTab === t.key ? " is-active" : ""}`;
    b.textContent = `${t.label} (${t.items.length})`;
    b.onclick = () => {
      audio.playSfx("menu_move");
      openQuestsModal(t.key);
    };
    tabBar.appendChild(b);
  }
  wrap.appendChild(tabBar);

  const list = document.createElement("div");
  list.className = "quest-list";
  const currentTab = tabs.find((t) => t.key === state.activeQuestTab) || tabs[0];

  for (const q of currentTab.items) {
    const st = getQuestStatus(currentTab.key, q);
    const card = document.createElement("div");
    card.className = `quest-card is-${st.key}`;

    const badgeHtml = `<span class="quest-status-badge is-${st.key}">${st.label}</span>`;
    const rewardsHtml = renderQuestRewardChips(q, currentTab.key);

    if (currentTab.key === "main") {
      const obj = (q.objectives || []).map((o) => `• ${o}`).join("<br>");
      card.innerHTML = `
        <div class="quest-main">
          <div class="quest-title-row">
            <strong>Act ${q.act}: ${q.title_th}</strong>
            <span class="badge">Lv.${q.level_req}+</span>
            <span class="badge">${q.zone_id}</span>
          </div>
          <div class="desc" style="line-height:1.5;margin-top:4px">${obj}</div>
          ${rewardsHtml}
        </div>
        <div class="quest-side">${badgeHtml}</div>`;
    } else if (currentTab.key === "character") {
      card.innerHTML = `
        <div class="quest-main">
          <div class="quest-title-row">
            <strong>${q.title_th}</strong>
            <span class="badge">${q.owner}</span>
            <span class="badge">${q.zone_id}</span>
          </div>
          <div class="desc">บอส: ${q.boss_id}</div>
          ${rewardsHtml}
        </div>
        <div class="quest-side">${badgeHtml}<div class="quest-actions"></div></div>`;
      addBossChallenge(card.querySelector(".quest-actions"), q.boss_id, "ท้าสู้บอส");
    } else if (currentTab.key === "bounty") {
      const nightTag = q.time_condition === "night_only" ? `<span class="badge dragon">☾ กลางคืน</span>` : "";
      card.innerHTML = `
        <div class="quest-main">
          <div class="quest-title-row">
            <strong>Rank ${q.rank}: ${q.boss_id}</strong>
            ${nightTag}
            <span class="badge">${q.zone_id}</span>
          </div>
          <div class="desc">ล่าค่าหัวระดับ Rank ${q.rank}${q.time_condition === "night_only" ? " • ปรากฏตัวเฉพาะกลางคืน" : ""}</div>
          ${rewardsHtml}
        </div>
        <div class="quest-side">${badgeHtml}<div class="quest-actions"></div></div>`;
      addBossChallenge(card.querySelector(".quest-actions"), q.boss_id, "ออกล่า");
    } else {
      card.innerHTML = `
        <div class="quest-main">
          <div class="quest-title-row">
            <strong>${q.title_th}</strong>
            <span class="badge">post_game</span>
            <span class="badge">${q.zone_id}</span>
          </div>
          <div class="desc">บอส: ${q.boss_id} • กติกา: ${q.party_rule}</div>
          ${rewardsHtml}
        </div>
        <div class="quest-side">${badgeHtml}<div class="quest-actions"></div></div>`;
      addBossChallenge(card.querySelector(".quest-actions"), q.boss_id, "ท้าทาย 100F");
    }

    list.appendChild(card);
  }

  wrap.appendChild(list);
  ui.openModal("บันทึกเควส & ล่าค่าหัว (Quest Tracker)", wrap);
}

const FALLBACK_WORLD_MAP = {
  title: "แผนที่โลก — อาณาจักรเงาบัลลังก์กับปีกเพลิง",
  viewBox: "0 0 1000 520",
  nodes: [
    { id: "zone1_castle_woods", label: "ปราสาท & ป่าหมอกพิษ", act: "Act 1", levelRange: [1, 12], x: 160, y: 360, color: "#34d399", accent: "#2e6f4e", hasNightExclusive: true, preview: "./assets/maps/bg_zone1_castle_woods.png", desc: "ท่อระบายน้ำใต้ปราสาทหลวงและป่าหมอกพิษ" },
    { id: "zone2_mines_ice", label: "เหมืองร้าง & ถ้ำน้ำแข็ง", act: "Act 2", levelRange: [12, 22], x: 330, y: 215, color: "#38bdf8", accent: "#3b82b8", hasNightExclusive: false, preview: "./assets/maps/bg_zone2_mines_ice.png", desc: "เหมืองแร่ของลุงบาร์กและถ้ำผลึกน้ำแข็ง" },
    { id: "zone3_sky_seals", label: "ซากปราสาทลอยฟ้า", act: "Act 3", levelRange: [22, 34], x: 540, y: 120, color: "#a78bfa", accent: "#7c6cd6", hasNightExclusive: false, preview: "./assets/maps/bg_zone3_sky_seals.png", desc: "ปราการเหนือเมฆและสามตราประทับธาตุ" },
    { id: "zone4_sea_ruins", label: "โลก Dark Gothic / ซากทะเล", act: "Act 4", levelRange: [35, 58], x: 520, y: 375, color: "#67e8f9", accent: "#4c7484", hasNightExclusive: true, preview: "./assets/maps/bg_zone4_sea_ruins.png", desc: "ซากวิหารริมทะเลในยุค World of Ruin" },
    { id: "zone5_volcano_ruin", label: "ปราสาทมาลคอร์ (ภูเขาไฟ)", act: "Act 4", levelRange: [55, 75], x: 740, y: 290, color: "#fb7185", accent: "#c2412e", hasNightExclusive: false, preview: "./assets/maps/bg_zone5_volcano_ruin.png", desc: "ป้อมออบซิเดียนกลางธารลาวา" },
    { id: "zone6_spire_100f", label: "หอคอยบททดสอบ 100 ชั้น", act: "Post-Game", levelRange: [75, 99], x: 865, y: 135, color: "#facc15", accent: "#8b5cf6", hasNightExclusive: true, preview: "./assets/maps/bg_zone6_spire_100f.png", desc: "ยอดหอคอยแห่งกาลเวลา" }
  ],
  edges: [
    { from: "zone1_castle_woods", to: "zone2_mines_ice", style: "main" },
    { from: "zone2_mines_ice", to: "zone3_sky_seals", style: "main" },
    { from: "zone3_sky_seals", to: "zone4_sea_ruins", style: "main" },
    { from: "zone2_mines_ice", to: "zone4_sea_ruins", style: "shortcut" },
    { from: "zone4_sea_ruins", to: "zone5_volcano_ruin", style: "main" },
    { from: "zone5_volcano_ruin", to: "zone6_spire_100f", style: "postgame" }
  ]
};

async function loadWorldMapData() {
  if (state.worldMapData) return state.worldMapData;
  try {
    const res = await fetch("./data/world_map.json");
    if (res.ok) {
      state.worldMapData = await res.json();
      return state.worldMapData;
    }
  } catch { /* fallback below */ }
  state.worldMapData = FALLBACK_WORLD_MAP;
  return state.worldMapData;
}

function countQuestsForZone(zoneId) {
  if (!state.quests || Array.isArray(state.quests)) return 0;
  let total = 0;
  for (const key of ["main_quests", "character_quests", "bounty_hunts", "post_game"]) {
    total += (state.quests[key] || []).filter((q) => q.zone_id === zoneId).length;
  }
  return total;
}

async function openZoneModal(selectedZoneId = null) {
  const prevZoneIndex = Number(state.zone) || 1;
  const [zones, wmap] = await Promise.all([state.mapLoader.listZones(), loadWorldMapData()]);
  // Restore active map after listZones() iterates through all 6 files
  await state.mapLoader.loadZone(prevZoneIndex);
  const currentZoneId = state.mapLoader.currentMap?.id || zones[prevZoneIndex - 1]?.id || "zone1_castle_woods";

  const nodeMap = new Map((wmap.nodes || []).map((n) => [n.id, n]));
  const isNight = state.timeOfDay === "night";
  let currentSelected = selectedZoneId && nodeMap.has(selectedZoneId)
    ? selectedZoneId
    : (nodeMap.has(currentZoneId) ? currentZoneId : wmap.nodes[0]?.id);

  const wrap = document.createElement("div");
  wrap.className = "wmap-wrap";

  // SVG World Map Stage
  const stage = document.createElement("div");
  stage.className = `wmap-stage${isNight ? " is-night" : " is-day"}`;

  const timeChip = document.createElement("div");
  timeChip.className = "wmap-time-chip";
  timeChip.textContent = isNight ? "☾ กลางคืน — แสงเมือง & เป้าหมายลับเปิดใช้งาน" : "☀ กลางวัน — ทัศนวิสัยแจ่มใส";
  stage.appendChild(timeChip);

  const SVG_NS = "http://www.w3.org/2000/svg";
  const mk = (tag, attrs = {}) => {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  };

  const svg = mk("svg", {
    class: "wmap-svg",
    viewBox: wmap.viewBox || "0 0 1000 520",
    preserveAspectRatio: "xMidYMid meet"
  });

  // Ocean & landmasses
  const defs = mk("defs");
  const oceanGrad = mk("linearGradient", { id: "wmapOcean", x1: "0%", y1: "0%", x2: "0%", y2: "100%" });
  oceanGrad.appendChild(mk("stop", { offset: "0%", "stop-color": isNight ? "#091024" : "#15324e" }));
  oceanGrad.appendChild(mk("stop", { offset: "100%", "stop-color": isNight ? "#050914" : "#0d2238" }));
  defs.appendChild(oceanGrad);
  svg.appendChild(defs);

  svg.appendChild(mk("rect", { x: 0, y: 0, width: 1000, height: 520, fill: "url(#wmapOcean)" }));

  // Subtle lat/lon cartography grid
  const grid = mk("g", { class: "wmap-grid" });
  for (let gx = 100; gx < 1000; gx += 100) grid.appendChild(mk("line", { x1: gx, y1: 0, x2: gx, y2: 520 }));
  for (let gy = 80; gy < 520; gy += 80) grid.appendChild(mk("line", { x1: 0, y1: gy, x2: 1000, y2: gy }));
  svg.appendChild(grid);

  // Twinkling stars at night
  if (isNight) {
    const stars = mk("g", { class: "wmap-stars" });
    const pts = [[70,48],[195,88],[310,42],[445,62],[650,40],[780,68],[940,56],[115,210],[895,295],[245,455],[640,468],[810,432]];
    for (const [sx, sy] of pts) stars.appendChild(mk("circle", { cx: sx, cy: sy, r: 1.8, fill: "#fef08a", opacity: 0.7 }));
    svg.appendChild(stars);
  }

  // Stylized continent silhouettes
  const landFill = isNight ? "#16202e" : "#223934";
  const landStroke = isNight ? "#334155" : "#4b6b5c";
  svg.appendChild(mk("path", {
    d: "M78,340 Q110,250 185,245 Q245,175 355,165 Q435,195 415,285 Q340,320 275,395 Q175,455 95,410 Z",
    fill: landFill, stroke: landStroke, "stroke-width": 2.5
  }));
  // Floating sky citadel island
  svg.appendChild(mk("path", {
    d: "M475,115 Q515,72 585,82 Q625,115 595,152 Q535,170 482,148 Z",
    fill: isNight ? "#211d3a" : "#2f2c56", stroke: "#7c6cd6", "stroke-width": 2
  }));
  // Eastern Ruin & Volcano continent
  svg.appendChild(mk("path", {
    d: "M445,355 Q505,315 585,320 Q655,235 760,220 Q845,250 825,345 Q735,405 630,415 Q525,455 455,405 Z",
    fill: isNight ? "#261a24" : "#34272c", stroke: isNight ? "#4c2c34" : "#6a4340", "stroke-width": 2.5
  }));
  // Celestial Spire island
  svg.appendChild(mk("path", {
    d: "M820,130 Q860,82 918,98 Q940,145 900,178 Q842,188 820,152 Z",
    fill: isNight ? "#261d40" : "#342758", stroke: "#a78bfa", "stroke-width": 2
  }));

  // Flowing dashed routes (edges)
  for (const edge of wmap.edges || []) {
    const a = nodeMap.get(edge.from);
    const b = nodeMap.get(edge.to);
    if (!a || !b) continue;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2 - 22;
    svg.appendChild(mk("path", {
      d: `M${a.x},${a.y} Q${mx},${my} ${b.x},${b.y}`,
      class: `wmap-route is-${edge.style || "main"}`,
      fill: "none"
    }));
  }

  // Drifting translucent cloud shadows
  const clouds = mk("g", { class: "wmap-clouds", "pointer-events": "none" });
  clouds.appendChild(mk("ellipse", { cx: 180, cy: 110, rx: 90, ry: 26, fill: "#fff", opacity: isNight ? 0.04 : 0.08 }));
  clouds.appendChild(mk("ellipse", { cx: 680, cy: 205, rx: 110, ry: 30, fill: "#fff", opacity: isNight ? 0.04 : 0.08 }));
  clouds.appendChild(mk("ellipse", { cx: 420, cy: 445, rx: 120, ry: 24, fill: "#fff", opacity: isNight ? 0.03 : 0.07 }));
  svg.appendChild(clouds);

  // Miniature compass rose
  const comp = mk("g", { transform: "translate(925, 455)", opacity: 0.72 });
  comp.appendChild(mk("circle", { cx: 0, cy: 0, r: 24, fill: "rgba(10,15,28,0.55)", stroke: "#d4af6a", "stroke-width": 1.5 }));
  comp.appendChild(mk("polygon", { points: "0,-20 5,0 0,6 -5,0", fill: "#fde047" }));
  comp.appendChild(mk("polygon", { points: "0,20 5,0 0,-6 -5,0", fill: "#64748b" }));
  const nTxt = mk("text", { x: 0, y: -28, "text-anchor": "middle", fill: "#fde047", "font-size": 11, "font-weight": 700 });
  nTxt.textContent = "N";
  comp.appendChild(nTxt);
  svg.appendChild(comp);

  // Clickable Zone Nodes
  const nodeGroups = new Map();
  const detailBox = document.createElement("div");
  detailBox.className = "wmap-detail";

  // Airship marker positioned at player's current zone
  const curNode = nodeMap.get(currentZoneId) || wmap.nodes[0];
  const airshipG = mk("g", {
    class: "wmap-airship",
    transform: `translate(${curNode.x + 28}, ${curNode.y - 26})`
  });
  const shipBody = mk("g", { class: "wmap-airship-bob" });
  shipBody.appendChild(mk("ellipse", { cx: 0, cy: -2, rx: 14, ry: 7, fill: "#f59e0b", stroke: "#111", "stroke-width": 1.8 }));
  shipBody.appendChild(mk("rect", { x: -7, y: 4, width: 14, height: 5, rx: 2, fill: "#78350f", stroke: "#111", "stroke-width": 1.2 }));
  shipBody.appendChild(mk("polygon", { points: "-14,-2 -20,-7 -18,2", fill: "#fde047", stroke: "#111", "stroke-width": 1 }));
  airshipG.appendChild(shipBody);

  const renderDetail = (zoneId) => {
    currentSelected = zoneId;
    const node = nodeMap.get(zoneId);
    if (!node) return;
    const zInfo = zones.find((z) => z.id === zoneId || z.zone_id === zoneId);
    const targetZoneIndex = Number(zInfo?.zone_id ?? zInfo?.zone) || (wmap.nodes.findIndex((n) => n.id === zoneId) + 1);
    const isHere = zoneId === currentZoneId;
    const qCount = countQuestsForZone(zoneId);

    for (const [nid, g] of nodeGroups.entries()) {
      g.classList.toggle("is-selected", nid === zoneId);
    }

    const lr = zInfo?.levelRange || node.levelRange || [1, 12];
    const nightBadge = node.hasNightExclusive
      ? `<span class="badge dragon">☾ กลางคืน</span>`
      : "";
    const metaParts = [`Lv.${lr[0]}–${lr[1]}`];
    if (qCount > 0) metaParts.push(`เควสในโซน: ${qCount}`);

    detailBox.innerHTML = `
      <div class="wmap-preview" style="background:linear-gradient(135deg, ${node.accent || "#1e293b"}, #0b0f18)">
        <img src="${node.preview || `./assets/maps/bg_${zoneId}.png`}" alt="${node.label}" />
      </div>
      <div class="wmap-info">
        <div class="wmap-info-title">
          <strong>${zInfo?.name || node.label}</strong>
          <span class="badge">${zInfo?.act || node.act}</span>
          ${nightBadge}
        </div>
        <div class="muted" style="font-size:12px;margin-bottom:2px;font-variant-numeric:tabular-nums">${metaParts.join(" • ")}</div>
        <div class="desc">${node.desc || ""}</div>
      </div>
      <div class="wmap-info-actions"></div>
    `;

    const prevImg = detailBox.querySelector(".wmap-preview img");
    if (prevImg) {
      prevImg.onerror = () => {
        prevImg.remove();
        const box = detailBox.querySelector(".wmap-preview");
        if (box) {
          box.style.display = "flex";
          box.style.alignItems = "center";
          box.style.justifyContent = "center";
          box.style.fontSize = "11px";
          box.style.color = "#fcd34d";
          box.textContent = node.act;
        }
      };
    }

    const travelBtn = document.createElement("button");
    travelBtn.className = isHere ? "small btn-primary" : "small btn-accent";
    travelBtn.textContent = isHere ? "อยู่ที่นี่" : "เดินทางไปยังโซนนี้";
    travelBtn.disabled = isHere;
    travelBtn.onclick = async () => {
      if (isHere) return;
      audio.playSfx("menu_confirm");
      travelBtn.disabled = true;
      travelBtn.textContent = "กำลังเดินทาง...";
      const from = curNode;
      const to = node;
      const start = performance.now();
      const dur = 420;
      await new Promise((resolve) => {
        const step = (now) => {
          const t = Math.min(1, (now - start) / dur);
          const ease = t * (2 - t);
          const ax = from.x + (to.x - from.x) * ease + 28;
          const ay = from.y + (to.y - from.y) * ease - 26 - Math.sin(t * Math.PI) * 18;
          airshipG.setAttribute("transform", `translate(${ax.toFixed(1)}, ${ay.toFixed(1)})`);
          if (t < 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
      state.zone = targetZoneIndex;
      await state.mapLoader.loadZone(targetZoneIndex);
      state.player.x = state.mapLoader.currentMap.spawn.x;
      state.player.y = state.mapLoader.currentMap.spawn.y;
      refreshHud();
      ui.closeModal();
      ui.toast(`เดินทางสู่ ${zInfo?.name || node.label}`);
    };
    detailBox.querySelector(".wmap-info-actions").appendChild(travelBtn);
  };

  for (const node of wmap.nodes || []) {
    const isHere = node.id === currentZoneId;
    const g = mk("g", {
      class: `wmap-node${isHere ? " is-current" : ""}${node.id === currentSelected ? " is-selected" : ""}`,
      transform: `translate(${node.x}, ${node.y})`,
      "data-zone-id": node.id
    });

    if (isNight && node.hasNightExclusive) {
      g.appendChild(mk("circle", { cx: 0, cy: 0, r: 28, fill: "#f59e0b", opacity: 0.22 }));
    }
    if (isHere) {
      g.appendChild(mk("circle", { cx: 0, cy: 0, r: 22, class: "wmap-pulse-ring", fill: "none", stroke: "#fde047", "stroke-width": 2.5 }));
    }
    g.appendChild(mk("circle", { cx: 0, cy: 0, r: 15, fill: node.accent || "#334155", stroke: isHere ? "#fde047" : node.color, "stroke-width": isHere ? 3.5 : 2.5 }));
    g.appendChild(mk("circle", { cx: 0, cy: 0, r: 6, fill: node.color }));

    // Labels under node (widened for clean moon badge padding)
    const titleBg = mk("rect", { x: -88, y: 20, width: 176, height: 34, rx: 7, fill: "rgba(9,13,22,0.84)", stroke: isHere ? "#fde047" : "rgba(148,163,184,0.3)", "stroke-width": 1 });
    const titleTxt = mk("text", { x: 0, y: 34, "text-anchor": "middle", fill: "#f8fafc", "font-size": 11, "font-weight": 700 });
    titleTxt.textContent = node.label;
    const subTxt = mk("text", { x: 0, y: 48, "text-anchor": "middle", fill: "#fcd34d", "font-size": 9.5, "font-weight": 600 });
    subTxt.textContent = `${node.act} • Lv.${node.levelRange[0]}–${node.levelRange[1]}${node.hasNightExclusive ? " • ☾" : ""}`;
    g.appendChild(titleBg);
    g.appendChild(titleTxt);
    g.appendChild(subTxt);

    g.onclick = () => {
      audio.playSfx("menu_move");
      renderDetail(node.id);
    };
    nodeGroups.set(node.id, g);
    svg.appendChild(g);
  }

  svg.appendChild(airshipG);
  stage.appendChild(svg);
  wrap.appendChild(stage);

  // Mobile-friendly Quick Zone Switcher pill strip
  const quickStrip = document.createElement("div");
  quickStrip.className = "wmap-quick-switcher";
  const quickBtns = new Map();
  const syncQuickActive = (zid) => {
    for (const [id, qb] of quickBtns.entries()) {
      qb.classList.toggle("is-selected", id === zid);
    }
  };
  for (const node of wmap.nodes || []) {
    const qb = document.createElement("button");
    qb.className = `wmap-quick-btn${node.id === currentSelected ? " is-selected" : ""}`;
    qb.textContent = `${node.act}: ${node.label.split(" ")[0]}`;
    qb.onclick = () => {
      audio.playSfx("menu_move");
      renderDetail(node.id);
      syncQuickActive(node.id);
    };
    quickBtns.set(node.id, qb);
    quickStrip.appendChild(qb);
  }
  for (const [nid, g] of nodeGroups.entries()) {
    const origClick = g.onclick;
    g.onclick = () => {
      if (origClick) origClick();
      syncQuickActive(nid);
    };
  }
  wrap.appendChild(quickStrip);
  wrap.appendChild(detailBox);
  renderDetail(currentSelected);
  syncQuickActive(currentSelected);

  ui.openModal(wmap.title || "แผนที่โลก — 6 โซนหลัก", wrap);
}

function openEquipmentModal(selectedCharId = "hero") {
  const member = state.partyRoster.find((p) => p.id === selectedCharId) || state.partyRoster[0];
  applyEffectiveStats(member, state.items);

  const wrap = document.createElement("div");
  wrap.style.cssText = "display:flex;flex-direction:column;gap:12px;";

  // Character selector strip
  const tabs = document.createElement("div");
  tabs.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;";
  for (const p of state.partyRoster) {
    const b = document.createElement("button");
    b.className = p.id === member.id ? "small btn-primary" : "small";
    b.textContent = (p.name === "Princess Elena" ? "Elena" : p.name.split(" ")[0]);
    b.onclick = () => openEquipmentModal(p.id);
    tabs.appendChild(b);
  }
  wrap.appendChild(tabs);

  // Current effective stats summary
  const resistList = Object.entries(member.element_resist || {})
    .map(([el, val]) => `${el} -${Math.round(val * 100)}%`).join(", ") || "ไม่มี";
  const summary = document.createElement("div");
  summary.className = "list-item";
  summary.innerHTML = `
    <div>
      <strong>${member.name_th || member.name}</strong> <span class="badge">Lv.${member.level}</span>
      <div class="desc">HP ${member.hp}/${member.maxHp} • MP ${member.mp}/${member.maxMp} • ATK ${member.atk} • DEF ${member.def} • MAG ${member.mag} • SPD ${member.spd}</div>
      <div class="desc">ต้านทานธาตุ: ${resistList} • โบนัส Rage: x${(member.rage_gain_mult || 1).toFixed(2)}</div>
    </div>
  `;
  wrap.appendChild(summary);

  // Equipment slots
  for (const slot of EQUIP_SLOTS) {
    const currentId = member.equipped?.[slot.key] || null;
    const currentItem = findItemById(state.items, currentId);
    const box = document.createElement("div");
    box.className = "list-item";
    box.style.cssText = "flex-direction:column;align-items:stretch;gap:8px;";
    const head = document.createElement("div");
    head.style.cssText = "display:flex;justify-content:space-between;align-items:center;";
    head.innerHTML = `<span><strong>${slot.label}:</strong> ${currentItem ? currentItem.name : '<span class="muted">ว่าง</span>'}</span>`;
    if (currentItem) {
      const unBtn = document.createElement("button");
      unBtn.className = "small";
      unBtn.textContent = "ถอด";
      unBtn.onclick = () => {
        equipItem(member, state.items, slot.key, null);
        openEquipmentModal(member.id);
      };
      head.appendChild(unBtn);
    }
    box.appendChild(head);

    const candidates = getEquippableItems(member, state.items, slot.key);
    if (!candidates.length) {
      const empty = document.createElement("div");
      empty.className = "muted";
      empty.textContent = slot.key === "weapon" ? "ไม่มีอาวุธที่ตรงเจ้าของในกระเป๋า" : "ไม่มีอุปกรณ์ในกระเป๋า";
      box.appendChild(empty);
    } else {
      for (const it of candidates) {
        const diff = previewEquipDiff(member, state.items, slot.key, it.id);
        const row = document.createElement("div");
        row.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;background:rgba(255,255,255,0.03);border-radius:6px;";
        row.innerHTML = `<div><strong>${it.name}</strong> <span class="muted">(มี x${it.qty})</span><div class="desc">${formatDiffTag(diff)}</div></div>`;
        const eqBtn = document.createElement("button");
        eqBtn.className = currentId === it.id ? "small btn-primary" : "small";
        eqBtn.textContent = currentId === it.id ? "ใส่อยู่" : "สวมใส่";
        eqBtn.disabled = currentId === it.id;
        eqBtn.onclick = () => {
          const res = equipItem(member, state.items, slot.key, it.id);
          if (!res.ok) return ui.toast(res.reason);
          ui.toast(`สวมใส่ ${it.name} ให้ ${member.name_th || member.name}`);
          openEquipmentModal(member.id);
        };
        row.appendChild(eqBtn);
        box.appendChild(row);
      }
    }
    wrap.appendChild(box);
  }

  ui.openModal("สวมใส่อุปกรณ์ (Equipment)", wrap);
}

function openShopModal(tab = "buy") {
  const wrap = document.createElement("div");
  wrap.style.cssText = "display:flex;flex-direction:column;gap:10px;";

  const header = document.createElement("div");
  header.style.cssText = "display:flex;justify-content:space-between;align-items:center;";
  header.innerHTML = `
    <div style="display:flex;gap:6px">
      <button id="shop-tab-buy" class="small ${tab === "buy" ? "btn-primary" : ""}">ซื้อ</button>
      <button id="shop-tab-sell" class="small ${tab === "sell" ? "btn-primary" : ""}">ขาย</button>
    </div>
    <div class="badge" style="color:var(--gold-bright);border-color:var(--gold)">Gold: ${state.gold.toLocaleString()}G</div>
  `;
  header.querySelector("#shop-tab-buy").onclick = () => openShopModal("buy");
  header.querySelector("#shop-tab-sell").onclick = () => openShopModal("sell");
  wrap.appendChild(header);

  const shopItems = state.items.filter((it) => ["consumable", "weapon", "armor", "accessory"].includes(it.type));
  for (const it of shopItems) {
    const buyPrice = it.price > 0 ? it.price : (it.type === "weapon" ? 1500 : 500);
    const sellPrice = Math.max(10, Math.round(buyPrice * 0.5));
    const row = document.createElement("div");
    row.className = "list-item";
    row.innerHTML = `
      <div>
        <strong>${it.name}</strong> <span class="badge">${it.type}</span> <span class="muted">มี x${it.qty ?? 0}</span>
        <div class="desc">${it.desc}</div>
      </div>
    `;
    const btn = document.createElement("button");
    if (tab === "buy") {
      btn.className = "small btn-primary";
      btn.textContent = `ซื้อ ${buyPrice.toLocaleString()}G`;
      btn.onclick = () => {
        if (state.gold < buyPrice) return ui.toast("Gold ไม่พอ!");
        state.gold -= buyPrice;
        it.qty = (it.qty || 0) + 1;
        refreshHud();
        ui.toast(`ซื้อ ${it.name} สำเร็จ (-${buyPrice.toLocaleString()}G)`);
        openShopModal("buy");
      };
    } else {
      btn.className = "small";
      btn.textContent = `ขาย +${sellPrice.toLocaleString()}G`;
      btn.disabled = (it.qty || 0) <= 0;
      btn.onclick = () => {
        if ((it.qty || 0) <= 0) return;
        it.qty -= 1;
        state.gold += sellPrice;
        refreshHud();
        ui.toast(`ขาย ${it.name} (+${sellPrice.toLocaleString()}G)`);
        openShopModal("sell");
      };
    }
    row.appendChild(btn);
    wrap.appendChild(row);
  }

  ui.openModal("ร้านค้าประจำเมือง (Shop)", wrap);
}

function handleSaveGame() {
  const res = saveGameState(state);
  if (res.ok) {
    audio.playSfx("save");
    const btnContinue = document.getElementById("btn-continue");
    if (btnContinue) btnContinue.classList.remove("hidden");
    ui.toast("บันทึกเกมเรียบร้อยแล้ว!");
  } else {
    ui.toast(`บันทึกไม่สำเร็จ: ${res.reason}`);
  }
}

async function handleContinueGame() {
  const saved = loadGameState();
  if (!saved) return ui.toast("ไม่พบข้อมูลเซฟ");

  state.gold = saved.gold ?? state.gold;
  state.level = saved.level ?? state.level;
  state.exp = saved.exp ?? state.exp;
  state.timeOfDay = saved.time_of_day || "day";
  state.zone = Number(saved.zone_id) || 1;
  if (Array.isArray(saved.activePartyIds) && saved.activePartyIds.length) {
    state.activePartyIds = saved.activePartyIds;
  }
  state.unlockedModes = new Set(saved.unlockedModes || []);
  if (saved.quests) state.quests = saved.quests;

  // Restore inventory
  for (const si of saved.inventory || []) {
    const item = state.items.find((x) => x.id === si.id);
    if (item) {
      item.qty = si.qty;
      item.owned = Boolean(si.owned);
    }
  }
  // Restore party
  for (const sp of saved.party || []) {
    const m = state.partyRoster.find((x) => x.id === sp.id);
    if (!m) continue;
    m.level = sp.level ?? m.level;
    m.unlocked = sp.unlocked !== false;
    m.equipped = { weapon: null, armor: null, accessory: null, ...(sp.equipped || {}) };
    applyEffectiveStats(m, state.items);
    m.hp = Math.min(m.maxHp, Math.max(1, sp.hp ?? m.maxHp));
    m.mp = Math.min(m.maxMp, sp.mp ?? m.maxMp);
    m.rage = sp.rage ?? 50;
    m.lb = m.rage;
    m.canUseLimitBreak = Boolean(sp.canUseLimitBreak);
  }

  await state.mapLoader.loadZone(state.zone);
  const spawn = state.mapLoader.currentMap.spawn;
  state.player.x = spawn.x;
  state.player.y = spawn.y;
  state.mode = "EXPLORE";
  ui.setMode("EXPLORE");
  audio.playBgm("explore", { isNight: state.timeOfDay === "night" });
  refreshHud();
  ui.toast(`โหลดเซฟสำเร็จ! (Zone ${state.zone} • Lv.${state.level})`);
}

function bindEvents() {
  // Auto-unlock Web Audio API on first user gesture + Mute button
  const btnAudio = document.getElementById("btn-audio-toggle");
  const syncAudioIcon = () => {
    if (btnAudio) btnAudio.textContent = audio.isMuted() ? "🔇" : "🔊";
  };
  syncAudioIcon();
  if (btnAudio) {
    btnAudio.onclick = (e) => {
      e.stopPropagation();
      audio.toggleMute();
      syncAudioIcon();
      ui.toast(audio.isMuted() ? "🔇 ปิดเสียงแล้ว" : "🔊 เปิดเสียง 16-bit แล้ว");
    };
  }
  const unlockOnce = () => {
    audio.unlock();
    if (state.mode === "TITLE") audio.playBgm("title");
    else if (state.mode === "EXPLORE") audio.playBgm("explore", { isNight: state.timeOfDay === "night" });
  };
  window.addEventListener("pointerdown", unlockOnce, { once: true });
  window.addEventListener("keydown", unlockOnce, { once: true });

  document.getElementById("btn-start").onclick = () => {
    audio.playSfx("menu_confirm");
    playCutscene("cutscenes/act1_escape.json", () => {
      audio.playBgm("explore", { isNight: state.timeOfDay === "night" });
      ui.toast("ใช้ WASD เดินสำรวจ, กด T สลับกลางวัน/กลางคืน หรือกด ปะทะ!");
    });
  };
  const btnContinue = document.getElementById("btn-continue");
  if (btnContinue) btnContinue.onclick = handleContinueGame;
  document.getElementById("btn-skip-intro").onclick = () => {
    audio.playSfx("menu_confirm");
    state.mode = "EXPLORE";
    ui.setMode("EXPLORE");
    audio.playBgm("explore", { isNight: state.timeOfDay === "night" });
  };
  document.getElementById("btn-dialog-next").onclick = () => {
    state.cutscene.idx += 1;
    showCurrentLine();
  };
  document.getElementById("btn-dialog-skip").onclick = finishCutscene;

  document.getElementById("btn-time-toggle").onclick = toggleTimeOfDay;
  document.getElementById("btn-menu").onclick = openInventoryModal;
  const btnEquip = document.getElementById("btn-equip");
  if (btnEquip) btnEquip.onclick = () => openEquipmentModal();
  const btnShop = document.getElementById("btn-shop");
  if (btnShop) btnShop.onclick = () => openShopModal("buy");
  const btnSave = document.getElementById("btn-save");
  if (btnSave) btnSave.onclick = handleSaveGame;
  document.getElementById("btn-party").onclick = openPartyModal;
  document.getElementById("btn-quests").onclick = openQuestsModal;
  document.getElementById("btn-zone-switch").onclick = openZoneModal;
  document.getElementById("btn-force-battle").onclick = () => {
    startBattle(state.mapLoader.rollEncounter(state.mapLoader.currentMap, state.timeOfDay), false);
  };
  document.getElementById("btn-modal-close").onclick = () => ui.closeModal();

  // Click enemy on Battle Canvas to select target
  canvas.addEventListener("click", (ev) => {
    if (state.mode !== "BATTLE" || !state.battle) return;
    const rect = canvas.getBoundingClientRect();
    const mx = ((ev.clientX - rect.left) / rect.width) * canvas.width;
    const my = ((ev.clientY - rect.top) / rect.height) * canvas.height;
    for (const e of state.battle.getLivingEnemies()) {
      const c = state.battle.getUnitCoords(e);
      const r = e.category === "boss" ? 58 : 40;
      if (Math.abs(mx - c.x) <= r && Math.abs(my - c.y) <= r) {
        state.battle.selectEnemy(e.uid);
        ui.setBanner(`เล็งเป้า: ${e.name.split(" (")[0]}`);
        break;
      }
    }
  });

  document.querySelectorAll("[data-cmd]").forEach((btn) => {
    btn.onclick = () => {
      const cmd = btn.getAttribute("data-cmd");
      const actor = state.battle.activeActor;
      if (!actor) return;

      if (cmd === "attack" || cmd === "defend" || cmd === "flee") {
        ui.hideSubPanel();
        state.battle.performAction(cmd);
      } else if (cmd === "skill") {
        const list = state.battle.getAvailableSkills(actor).map((s) => ({ label: s.name, meta: `${s.mp} MP`, value: s }));
        ui.showSubPanel(list, (s) => state.battle.performAction("skill", s));
      } else if (cmd === "tech") {
        const list = state.battle.getAvailableTechs(actor).map((s) => ({
          label: s.name,
          meta: s.isLimitBreak ? "LIMIT" : `${s.mp} MP/คน${s.canAfford === false ? " (ไม่พอ)" : ""}`,
          disabled: s.canAfford === false,
          title: s.canAfford === false ? "MP ของสมาชิกที่ร่วมท่าไม่พอ" : "",
          value: s
        }));
        ui.showSubPanel(list, (s) => state.battle.performAction("tech", s));
      } else if (cmd === "item") {
        const list = state.items.filter((i) => i.type === "consumable" && i.qty > 0).map((i) => ({ label: i.name, meta: `x${i.qty}`, value: i }));
        ui.showSubPanel(list, (i) => state.battle.performAction("item", i));
      }
    };
  });

  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    state.keys.add(k);
    if (state.mode === "CUTSCENE" && (k === " " || k === "enter")) {
      state.cutscene.idx += 1;
      showCurrentLine();
      return;
    }
    if (state.mode === "EXPLORE") {
      if (k === " " || k === "e") interactHere();
      else if (k === "t") toggleTimeOfDay();
      else if (k === "b") startBattle(state.mapLoader.rollEncounter(state.mapLoader.currentMap, state.timeOfDay), false);
      else if (k === "i") openInventoryModal();
      else if (k === "u") openEquipmentModal();
      else if (k === "s") openShopModal("buy");
      else if (k === "p") openPartyModal();
      else if (k === "q") openQuestsModal();
      else if (k === "m") openZoneModal();
      else if (k === "escape") ui.closeModal();
    }
  });
  window.addEventListener("keyup", (e) => state.keys.delete(e.key.toLowerCase()));
}

function update(dt) {
  state.time += dt;
  if (state.mode === "EXPLORE") {
    const modalOpen = !ui.el.modalOverlay?.classList.contains("hidden");
    if (!modalOpen && state.npcSystem && state.mapLoader?.currentMap) {
      const prevClock = state.npcSystem.getClockText();
      state.npcSystem.update(dt, state.player, state.mapLoader.currentMap, (period) => {
        const nextTod = period === "night" ? "night" : "day";
        if (nextTod !== state.timeOfDay) {
          state.timeOfDay = nextTod;
          audio.playBgm("explore", { isNight: nextTod === "night" });
        }
        refreshHud();
      });
      if (state.npcSystem.getClockText() !== prevClock) refreshHud();
    }
    state.player.moveCooldown = Math.max(0, state.player.moveCooldown - dt);
    if (state.player.moveCooldown <= 0) {
      if (state.keys.has("arrowup") || state.keys.has("w")) tryMove(0, -1);
      else if (state.keys.has("arrowdown") || state.keys.has("s")) tryMove(0, 1);
      else if (state.keys.has("arrowleft") || state.keys.has("a")) tryMove(-1, 0);
      else if (state.keys.has("arrowright") || state.keys.has("d")) tryMove(1, 0);
    }
  } else if (state.mode === "BATTLE") {
    state.battle.update(dt);
    ui.renderBattle(state.battle);
  }
}

function renderExplore() {
  const map = state.mapLoader.currentMap;
  if (!map) return;
  const tw = canvas.width / map.cols;
  const th = canvas.height / map.rows;

  for (let r = 0; r < map.rows; r++) {
    for (let c = 0; c < map.cols; c++) {
      const tile = map.grid[r][c];
      const x = c * tw;
      const y = r * th;
      if (tile === 1) {
        ctx.fillStyle = map.palette.wall;
        ctx.fillRect(x, y, tw, th);
        ctx.strokeStyle = "rgba(0,0,0,0.5)";
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, tw - 2, th - 2);
      } else {
        ctx.fillStyle = (r + c) % 2 === 0 ? map.palette.floor : map.palette.accent;
        ctx.fillRect(x, y, tw, th);
      }
      if (tile === 2) {
        ctx.fillStyle = "rgba(245, 185, 66, 0.28)";
        ctx.beginPath();
        ctx.arc(x + tw / 2, y + th / 2, tw * (0.36 + Math.sin(state.time * 4) * 0.04), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#f5b942";
        ctx.font = "bold 12px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("ฉาก", x + tw / 2, y + th / 2 + 4);
      } else if (tile === 3) {
        ctx.fillStyle = "rgba(232, 93, 104, 0.3)";
        ctx.beginPath();
        ctx.arc(x + tw / 2, y + th / 2, tw * (0.4 + Math.sin(state.time * 5) * 0.04), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ff8fa3";
        ctx.font = "bold 12px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("BOSS", x + tw / 2, y + th / 2 + 4);
      }
    }
  }

  // Day/Night ambient tint
  if (state.timeOfDay === "night") {
    ctx.fillStyle = "rgba(10, 18, 42, 0.42)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // Eldoria Town NPCs (Zone 1 schedules & ambient chatter bubbles)
  if (state.npcSystem && (map.id === "zone1_castle_woods" || Number(state.zone) === 1)) {
    state.npcSystem.render(ctx, map, tw, th, state.time);
  }

  // Player (Chrono-style thick clean outline)
  const px = state.player.x * tw + tw / 2;
  const py = state.player.y * th + th / 2;
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.beginPath();
  ctx.ellipse(px, py + 15, 16, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#d4af6a";
  ctx.beginPath();
  ctx.arc(px, py, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#111";
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = "#111";
  ctx.font = "bold 12px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("Hero", px, py + 4);

  // Batch V-HD2D: Dynamic evening/night lighting bloom & ambient particles
  const period = getCurrentLightPeriod();
  renderHd2dExploreBloom(map, tw, th, period);
  renderAmbientParticles(period, false);
}

// ===== Batch V-HD2D: HD-2D Lite Dynamic Lighting & Ambient Particles =====
const reducedMotionQuery = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(prefers-reduced-motion: reduce)")
  : null;

const HD2D_PARTICLE_COUNT = 22;
const hd2dParticles = Array.from({ length: HD2D_PARTICLE_COUNT }, (_, i) => ({
  x: Math.random() * 1280,
  y: Math.random() * 720,
  vx: (Math.random() - 0.5) * 14,
  vy: 8 + Math.random() * 12,
  size: 1.8 + Math.random() * 2.8,
  phase: Math.random() * Math.PI * 2,
  isMist: i < 4
}));

function getCurrentLightPeriod() {
  if (state.timeOfDay === "night") return "night";
  if (state.npcSystem && typeof state.npcSystem.getPeriod === "function") {
    return state.npcSystem.getPeriod();
  }
  return "morning";
}

function drawScreenGlow(x, y, radius, innerColor, midColor) {
  const grad = ctx.createRadialGradient(x, y, 4, x, y, radius);
  grad.addColorStop(0, innerColor);
  grad.addColorStop(0.45, midColor);
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function renderHd2dExploreBloom(map, tw, th, period) {
  const isWarmNight = period === "evening" || period === "night";
  if (!isWarmNight) return;
  const isEldoria = map.id === "zone1_castle_woods" || Number(state.zone) === 1;
  const t = state.time;

  ctx.save();
  ctx.globalCompositeOperation = "screen";

  if (isEldoria && state.npcSystem) {
    const nightBoost = period === "night" ? 1.0 : 0.72;
    const ls = state.npcSystem.lightStates || {};

    // Gareth's moving lantern glow
    const gareth = state.npcSystem.npcs?.find((n) => n.role === "guard" || n.id.includes("guard"));
    if (gareth && (gareth.lanternOn || isWarmNight)) {
      const gp = state.npcSystem.toMapCoords(gareth.worldX, gareth.worldY, map);
      const pulse = 1 + Math.sin(t * 5.2) * 0.06;
      drawScreenGlow(
        gp.x * tw,
        gp.y * th,
        125 * pulse,
        `rgba(255, 198, 98, ${(0.52 * nightBoost).toFixed(3)})`,
        `rgba(249, 138, 42, ${(0.22 * nightBoost).toFixed(3)})`
      );
    }

    // Torin's flickering forge glow ({ x: 22, y: 10 })
    if (ls.forge_light === "on" || period === "evening") {
      const fp = state.npcSystem.toMapCoords(22, 10, map);
      const flicker = 1 + Math.sin(t * 7.5) * 0.1 + Math.sin(t * 13.1) * 0.05;
      drawScreenGlow(
        fp.x * tw,
        fp.y * th,
        135 * flicker,
        `rgba(255, 148, 56, ${(0.56 * nightBoost).toFixed(3)})`,
        `rgba(234, 88, 12, ${(0.24 * nightBoost).toFixed(3)})`
      );
    }

    // House window warm spill (home_light: on)
    if (ls.home_light === "on" || period === "evening") {
      const windows = [
        { x: 6, y: 6 },
        { x: 16, y: 5 },
        { x: 4, y: 14 }
      ];
      for (const w of windows) {
        const wp = state.npcSystem.toMapCoords(w.x, w.y, map);
        drawScreenGlow(
          wp.x * tw,
          wp.y * th,
          92,
          `rgba(255, 214, 130, ${(0.38 * nightBoost).toFixed(3)})`,
          `rgba(245, 158, 11, ${(0.14 * nightBoost).toFixed(3)})`
        );
      }
    }
  } else if (period === "night") {
    // Subtle moonlit camp/player rim bloom in other zones at night
    const px = state.player.x * tw + tw / 2;
    const py = state.player.y * th + th / 2;
    drawScreenGlow(px, py, 110, "rgba(255, 208, 125, 0.28)", "rgba(245, 158, 11, 0.10)");
  }

  ctx.restore();
}

function renderHd2dBattleBloom(period) {
  if (period !== "evening" && period !== "night") return;
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  const pulse = 1 + Math.sin(state.time * 2.4) * 0.05;
  drawScreenGlow(canvas.width * 0.26, canvas.height * 0.45, 210 * pulse, "rgba(255, 168, 76, 0.16)", "rgba(234, 88, 12, 0.06)");
  drawScreenGlow(canvas.width * 0.72, canvas.height * 0.42, 190 * pulse, "rgba(125, 165, 255, 0.14)", "rgba(56, 189, 248, 0.05)");
  ctx.restore();
}

function updateAmbientParticles(dt) {
  if (reducedMotionQuery?.matches) return;
  const period = getCurrentLightPeriod();
  const isNightLike = period === "evening" || period === "night";

  for (const p of hd2dParticles) {
    if (p.isMist) {
      p.x += (isNightLike ? 12 : 6) * dt;
      p.y += Math.sin(state.time * 0.4 + p.phase) * 3 * dt;
    } else if (isNightLike) {
      // Fireflies bob gently
      p.x += Math.sin(state.time * 0.9 + p.phase) * 14 * dt + p.vx * 0.2 * dt;
      p.y += Math.cos(state.time * 1.1 + p.phase * 1.3) * 10 * dt;
    } else {
      // Morning/Afternoon golden dust motes drift diagonally down
      p.x += (6 + p.vx * 0.35) * dt;
      p.y += p.vy * 0.75 * dt;
    }

    if (p.x > canvas.width + 80) p.x = -80;
    if (p.x < -80) p.x = canvas.width + 80;
    if (p.y > canvas.height + 40) p.y = -30;
    if (p.y < -40) p.y = canvas.height + 30;
  }
}

function renderAmbientParticles(period, isBattle) {
  if (reducedMotionQuery?.matches) return;
  const isNightLike = period === "evening" || period === "night";
  const t = state.time;

  ctx.save();
  for (const p of hd2dParticles) {
    if (p.isMist) {
      if (!isNightLike) continue;
      ctx.globalCompositeOperation = "screen";
      const mistR = isBattle ? 180 : 145;
      drawScreenGlow(p.x, canvas.height * 0.62 + (p.phase * 14) % 90, mistR, "rgba(155, 190, 235, 0.055)", "rgba(115, 150, 205, 0.025)");
    } else if (isNightLike) {
      ctx.globalCompositeOperation = "screen";
      const alpha = 0.28 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2.8 + p.phase));
      ctx.fillStyle = `rgba(253, 224, 71, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 0.9, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.globalCompositeOperation = "lighter";
      const alpha = 0.14 + 0.22 * (0.5 + 0.5 * Math.sin(t * 1.8 + p.phase));
      ctx.fillStyle = `rgba(255, 228, 158, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

const bgCache = new Map();
function getBattleBg(zoneId) {
  if (!zoneId) return null;
  if (bgCache.has(zoneId)) return bgCache.get(zoneId);
  const img = new Image();
  img.src = `./assets/maps/bg_${zoneId}.png`;
  bgCache.set(zoneId, img);
  return img;
}

function renderBattle() {
  const map = state.mapLoader.currentMap;
  ctx.save();
  if (state.battle.shakeTime > 0) {
    const mag = state.battle.shakeIntensity * Math.min(1, state.battle.shakeTime * 6);
    const sx = (Math.random() - 0.5) * 2 * mag;
    const sy = (Math.random() - 0.5) * 2 * mag;
    ctx.translate(sx, sy);
  }
  const bgImg = getBattleBg(map?.id);
  if (bgImg && bgImg.complete && bgImg.naturalWidth > 0) {
    const scale = Math.max(canvas.width / bgImg.naturalWidth, canvas.height / bgImg.naturalHeight);
    const dw = bgImg.naturalWidth * scale;
    const dh = bgImg.naturalHeight * scale;
    const dx = (canvas.width - dw) / 2;
    const dy = (canvas.height - dh) / 2;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bgImg, dx, dy, dw, dh);
    ctx.fillStyle = state.timeOfDay === "night" ? "rgba(8, 12, 28, 0.36)" : "rgba(0, 0, 0, 0.22)";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, state.timeOfDay === "night" ? "#0b1024" : (map?.palette.accent || "#111722"));
    grad.addColorStop(0.55, map?.palette.wall || "#232a3a");
    grad.addColorStop(1, "#0d1118");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // Backline Dragon Guardian wings aura (only shown once Infernus joins in Act 4)
  if (state.battle.party.some((p) => p.position === "back_dragon")) {
    const shieldActive = state.battle.wingShieldTurns > 0;
    ctx.fillStyle = shieldActive ? "rgba(249, 115, 22, 0.16)" : "rgba(249, 115, 22, 0.06)";
    ctx.fillRect(58, 130, 175, 360);
    ctx.strokeStyle = shieldActive ? "rgba(251, 146, 60, 0.85)" : "rgba(249, 115, 22, 0.28)";
    ctx.lineWidth = shieldActive ? 3 : 1.5;
    ctx.setLineDash([6, 6]);
    ctx.strokeRect(58, 130, 175, 360);
    ctx.setLineDash([]);
    ctx.fillStyle = shieldActive ? "#fed7aa" : "rgba(254, 215, 170, 0.72)";
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(shieldActive ? "เกราะปีกเพลิง ACTIVE!" : "Backline Guardian", 145, 152);
  }

  const getLungeOffset = (unit) => {
    if (!unit?.lungeTimer || !unit?.lungeMax) return 0;
    const prog = 1 - unit.lungeTimer / unit.lungeMax;
    return Math.sin(prog * Math.PI) * 28 * (unit.lungeDir || 1);
  };

  // Party units (crisp pixel-art sprites with imageSmoothingEnabled = false)
  for (const p of state.battle.party) {
    const baseC = state.battle.getUnitCoords(p);
    const c = { x: baseC.x + getLungeOffset(p), y: baseC.y };
    const active = p === state.battle.activeActor;
    const isDragon = p.position === "back_dragon";
    const useLate = state.level >= 25 || (p.id === "infernus" && state.level >= 15);
    const spritePath = getUnitSpritePath(p, useLate);
    const spriteImg = loadSprite(spritePath);
    ctx.save();
    ctx.globalAlpha = p.hp > 0 ? 1 : 0.3;

    if (active) {
      ctx.fillStyle = "rgba(242, 213, 148, 0.25)";
      ctx.beginPath();
      ctx.arc(c.x, c.y, isDragon ? 62 : 44 + Math.sin(state.time * 7) * 3, 0, Math.PI * 2);
      ctx.fill();
    }

    if (spriteImg && spriteImg.complete && spriteImg.naturalWidth > 0) {
      const targetH = isDragon ? 156 : 92;
      const scale = targetH / spriteImg.naturalHeight;
      const dw = Math.round(spriteImg.naturalWidth * scale);
      const dh = Math.round(spriteImg.naturalHeight * scale);
      const bob = p.hp > 0 ? Math.sin(state.time * (isDragon ? 2.6 : 4) + c.y) * 2.5 : 0;

      // Ground shadow
      ctx.fillStyle = "rgba(0,0,0,0.4)";
      ctx.beginPath();
      ctx.ellipse(c.x, c.y + dh / 2 - 4, dw * 0.38, 8, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.imageSmoothingEnabled = false;
      if (p.hitFlashTimer > 0) ctx.filter = "brightness(2.8) contrast(1.4)";
      ctx.drawImage(spriteImg, Math.round(c.x - dw / 2), Math.round(c.y - dh / 2 + bob), dw, dh);
      ctx.filter = "none";
      ctx.fillStyle = "#fff";
      ctx.font = "bold 12px sans-serif";
      ctx.textAlign = "center";
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 3;
      const label = p.name === "Princess Elena" ? "Elena" : p.name.split(" ")[0];
      ctx.strokeText(label, c.x, c.y + dh / 2 + 16);
      ctx.fillText(label, c.x, c.y + dh / 2 + 16);
    } else {
      if (isDragon) {
        const wingSpan = 56 + Math.sin(state.time * 3.5) * 4;
        ctx.fillStyle = "rgba(234, 88, 12, 0.65)";
        ctx.strokeStyle = "#111";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(c.x - wingSpan, c.y - 46);
        ctx.lineTo(c.x - wingSpan + 14, c.y + 18);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(c.x + wingSpan, c.y - 46);
        ctx.lineTo(c.x + wingSpan - 14, c.y + 18);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.fillStyle = p.hitFlashTimer > 0 ? "#ffffff" : (p.color || "#d4af6a");
      ctx.beginPath();
      ctx.arc(c.x, c.y, isDragon ? 36 : 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = active ? "#f2d594" : "#111";
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.fillStyle = "#fff";
      ctx.font = "bold 13px sans-serif";
      ctx.fillText(p.name === "Princess Elena" ? "Elena" : p.name.split(" ")[0], c.x, c.y + (isDragon ? 54 : 44));
    }
    ctx.restore();
  }

  // Enemies with enemy_tier badge and crisp pixel-art sprites
  for (const e of state.battle.enemies) {
    if (e.hp <= 0) continue;
    const baseC = state.battle.getUnitCoords(e);
    const c = { x: baseC.x + getLungeOffset(e), y: baseC.y };
    const isBoss = e.category === "boss" || ["midboss", "quest_boss", "bounty_boss", "storyboss", "superboss"].includes(e.enemy_tier);
    const r = isBoss ? 52 : 34;
    const spriteImg = loadSprite(getUnitSpritePath(e));

    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + r + 8, r * 0.88, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    if (e.chargingUltimate) {
      ctx.save();
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(c.x, c.y, r + 18 + Math.sin(state.time * 10) * 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (spriteImg && spriteImg.complete && spriteImg.naturalWidth > 0) {
      const targetH = isBoss ? 142 : 84;
      const scale = targetH / spriteImg.naturalHeight;
      const dw = Math.round(spriteImg.naturalWidth * scale);
      const dh = Math.round(spriteImg.naturalHeight * scale);
      const bob = Math.sin(state.time * 3 + c.x) * 2;
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      if (e.hitFlashTimer > 0) ctx.filter = "brightness(2.8) contrast(1.4)";
      ctx.drawImage(spriteImg, Math.round(c.x - dw / 2), Math.round(c.y - dh / 2 + bob), dw, dh);
      ctx.filter = "none";
      ctx.restore();
    } else {
      ctx.fillStyle = e.hitFlashTimer > 0 ? "#ffffff" : (e.color || "#e85d68");
      ctx.beginPath();
      ctx.roundRect(c.x - r, c.y - r, r * 2, r * 2, 16);
      ctx.fill();
      ctx.strokeStyle = e.chargingUltimate ? "#fde047" : (e.enraged ? "#f97316" : "#111");
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    const bw = r * 2.2;
    const pct = Math.max(0, e.hp / e.maxHp);
    ctx.fillStyle = "rgba(0,0,0,0.65)";
    ctx.fillRect(c.x - bw / 2, c.y - r - 18, bw, 8);
    ctx.fillStyle = "#e85d68";
    ctx.fillRect(c.x - bw / 2, c.y - r - 18, bw * pct, 8);

    // Selected target reticle
    if (state.battle.selectedEnemyUid === e.uid) {
      const bob = Math.sin(state.time * 8) * 3;
      ctx.fillStyle = "#fde047";
      ctx.font = "bold 14px sans-serif";
      ctx.textAlign = "center";
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 3;
      ctx.strokeText("▼ TARGET", c.x, c.y - r - 24 + bob);
      ctx.fillText("▼ TARGET", c.x, c.y - r - 24 + bob);
    }

    ctx.fillStyle = "#fff";
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "center";
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 3;
    const shortName = e.name.split(" (")[0];
    ctx.strokeText(shortName, c.x, c.y + r + 24);
    ctx.fillText(shortName, c.x, c.y + r + 24);
    ctx.fillStyle = "#fcd34d";
    ctx.font = "10px sans-serif";
    ctx.fillText(`[${e.enemy_tier}]`, c.x, c.y + r + 38);
  }

  // Procedural VFX (slash / burst / ring)
  for (const v of state.battle.vfxList || []) {
    const t = 1 - v.timer / Math.max(0.01, v.maxTimer);
    const alpha = Math.max(0, 1 - t);
    ctx.save();
    ctx.globalAlpha = alpha;
    if (v.kind === "slash") {
      const len = v.size * (0.65 + t * 0.65);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 6 * (1 - t * 0.6);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(v.x - len * 0.7, v.y + len * 0.55);
      ctx.lineTo(v.x + len * 0.7, v.y - len * 0.55);
      ctx.stroke();
      ctx.strokeStyle = v.color;
      ctx.lineWidth = 3 * (1 - t * 0.5);
      ctx.beginPath();
      ctx.moveTo(v.x - len * 0.45, v.y - len * 0.65);
      ctx.lineTo(v.x + len * 0.45, v.y + len * 0.65);
      ctx.stroke();
    } else if (v.kind === "burst") {
      const rad = v.size * (0.25 + t * 0.95);
      ctx.fillStyle = v.color;
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4 + t * 0.6;
        const px = v.x + Math.cos(ang) * rad;
        const py = v.y + Math.sin(ang) * rad;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(1.5, 6 * (1 - t)), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = v.color;
      ctx.lineWidth = 3 * (1 - t);
      ctx.beginPath();
      ctx.arc(v.x, v.y, rad * 0.65, 0, Math.PI * 2);
      ctx.stroke();
    } else if (v.kind === "ring") {
      const rad = v.size * (0.2 + t * 1.15);
      ctx.strokeStyle = v.color;
      ctx.lineWidth = 7 * (1 - t * 0.7);
      ctx.beginPath();
      ctx.arc(v.x, v.y, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2.5 * (1 - t * 0.7);
      ctx.beginPath();
      ctx.arc(v.x, v.y, rad * 0.75, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Batch V-HD2D: Subtle evening/night battle bloom & ambient particles (behind damage numbers)
  const battlePeriod = getCurrentLightPeriod();
  renderHd2dBattleBloom(battlePeriod);
  renderAmbientParticles(battlePeriod, true);

  // Styled floating damage / heal numbers
  for (const fx of state.battle.animEffects) {
    const ratio = fx.maxTimer ? fx.timer / fx.maxTimer : 1;
    const scale = fx.scale || 1.0;
    const fontSize = Math.round(22 * scale);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, ratio * 1.6));
    ctx.font = `900 ${fontSize}px sans-serif`;
    ctx.textAlign = "center";
    ctx.strokeStyle = "#000";
    ctx.lineWidth = fx.isCrit ? 5 : 4;
    ctx.lineJoin = "round";
    ctx.strokeText(fx.text, fx.x, fx.y);
    ctx.fillStyle = fx.color;
    ctx.fillText(fx.text, fx.x, fx.y);
    ctx.restore();
  }
  ctx.restore();
}

function render() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (state.mode === "BATTLE") renderBattle();
  else renderExplore();
}

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - (state.lastTime || now)) / 1000);
  state.lastTime = now;
  if (state.mapLoader) {
    try {
      update(dt);
      updateAmbientParticles(dt);
      render();
    } catch (err) {
      console.error("Game loop error:", err);
      ctx.save();
      ctx.fillStyle = "#ff5555";
      ctx.font = "bold 18px monospace";
      ctx.textAlign = "left";
      ctx.fillText(`RENDER ERROR: ${err?.message || err}`, 24, 90);
      ctx.restore();
    }
  }
}

init();
