import { audio } from "./audio.js";

const spriteCache = new Map();

/**
 * โหลดภาพสไปรต์ .png พร้อมแคช (ถ้าไฟล์ยังไม่มีจะคืนค่า null โดยไม่ error)
 */
export function loadSprite(path) {
  if (!path || typeof Image === "undefined") return null;
  if (spriteCache.has(path)) {
    const entry = spriteCache.get(path);
    return entry.ready ? entry.img : null;
  }
  const img = new Image();
  const entry = { img, ready: false, failed: false };
  spriteCache.set(path, entry);
  img.onload = () => { entry.ready = true; };
  img.onerror = () => { entry.failed = true; };
  img.src = path;
  return null;
}

export function getUnitSpritePath(unit, useLateForm = false) {
  if (!unit) return null;
  if (typeof unit.sprite === "string") return unit.sprite;
  if (unit.forms) {
    if (useLateForm && unit.forms.late?.sprite) return unit.forms.late.sprite;
    if (unit.forms.early?.sprite) return unit.forms.early.sprite;
  }
  return null;
}

/**
 * คำนวณการเพิ่มเกจความโกรธ (Rage / Limit Gauge) เมื่อได้รับความเสียหาย
 * @param {Object} unit - ตัวละครหรือบอสที่โดนโจมตี
 * @param {Number} damage - ความเสียหายที่ได้รับ
 */
export function addRageOnDamage(unit, damage, isAoe = false) {
  if (!unit.maxRage) unit.maxRage = 100;
  if (unit.rage === undefined) unit.rage = 0;

  // คำนวณ % เกจที่ได้จากสัดส่วนเลือดที่เสียไป
  let ratio = (damage / Math.max(1, unit.maxHp)) * 190;
  if (isAoe) ratio *= 1.1;

  // ถ้าเลือดใกล้หมด (ต่ำกว่า 25%) จะโกรธง่ายขึ้น 1.5 เท่า
  const isCriticalHp = (unit.hp / Math.max(1, unit.maxHp)) <= 0.25;
  if (isCriticalHp) {
    ratio *= 1.5;
    unit.isEnragedState = true; // เปิดออร่าแดงในหน้า UI
  }

  unit.rage = Math.min(unit.maxRage, Math.round(unit.rage + ratio));

  // เช็กว่าเกจเต็ม 100% หรือยัง
  if (unit.rage >= unit.maxRage) {
    unit.canUseLimitBreak = true;
    return { ready: true, isCriticalHp };
  }
  return { ready: false, isCriticalHp };
}

/**
 * เรียกใช้ท่าไม้ตายแล้วรีเซ็ตเกจกลับเป็น 0
 */
export function consumeLimitBreak(unit) {
  if (!unit.canUseLimitBreak) return false;
  unit.rage = 0;
  unit.canUseLimitBreak = false;
  return true;
}

/**
 * BattleEngine — ระบบต่อสู้ ATB + Backline Guardian (Infernus) + Rage Gauge / Limit Break
 */
export class BattleEngine {
  constructor(party, enemies, skillsData) {
    this.party = party;
    this.enemies = enemies;
    this.skills = skillsData;
    this.logs = [];
  }

  /** อัปเดตเกจ ATB ตามความเร็วของแต่ละตัวละคร */
  tickATB(deltaTime) {
    const allUnits = [...this.party, ...this.enemies].filter((u) => u.hp > 0);
    for (const unit of allUnits) {
      if (unit.atb === undefined) unit.atb = 0;
      const hasteMultiplier = unit.buffs?.haste ? 1.5 : 1.0;
      unit.atb = Math.min(100, unit.atb + unit.spd * hasteMultiplier * deltaTime);
    }
  }

  /** คำนวณเกจความโกรธ (Rage / Limit Break) เมื่อโดนโจมตี */
  addRageOnDamage(unit, damage, isAoe = false) {
    if (!unit.maxRage) unit.maxRage = 100;
    if (unit.rage === undefined) unit.rage = 0;

    let gain = (damage / Math.max(1, unit.maxHp)) * 190;
    if (isAoe) gain *= 1.1;
    const isCriticalHp = unit.hp / Math.max(1, unit.maxHp) <= 0.25;

    if (isCriticalHp) {
      gain *= 1.5;
      unit.isEnragedState = true;
    }

    unit.rage = Math.min(unit.maxRage, Math.round(unit.rage + gain));
    if (unit.rage >= unit.maxRage) {
      unit.canUseLimitBreak = true;
      return { ready: true, isCriticalHp };
    }
    return { ready: false, isCriticalHp };
  }

  /** ตรวจสอบว่า Infernus (แนวหลัง) จะกางปีกรับดาเมจแทนเพื่อนหรือไม่ */
  checkDragonGuardianCover(target, element) {
    const infernus = this.party.find((u) => u.id === "infernus" && u.hp > 0);
    if (!infernus || target.id === "infernus") return { covered: false, redirectTarget: target, multiplier: 1.0 };

    // ลดดาเมจธาตุไฟให้ทีมอัตโนมัติ 25%
    let elementMultiplier = element === "fire" ? 0.75 : 1.0;

    // หากมีเกราะปีกเพลิง (Dragon Wing Shelter)
    if (target.buffs?.wingShelter > 0) {
      elementMultiplier *= 0.5;
    }

    // โอกาส 30% กางปีกรับดาเมจแทนเพื่อนที่ HP < 30%
    if (target.hp / Math.max(1, target.maxHp) < 0.3 && Math.random() < 0.3) {
      this.logs.push(`${infernus.name_th || infernus.name} กางปีกเพลิงพุ่งมารับการโจมตีแทน ${target.name_th || target.name}!`);
      return { covered: true, redirectTarget: infernus, multiplier: elementMultiplier * 0.7 };
    }

    return { covered: false, redirectTarget: target, multiplier: elementMultiplier };
  }

  /** คำนวณความเสียหายและหัก HP */
  applyDamage(attacker, target, powerMultiplier = 1.0, element = "physical") {
    const guardInfo = this.checkDragonGuardianCover(target, element);
    const actualTarget = guardInfo.redirectTarget;

    const baseAtk = element === "physical" ? attacker.atk : attacker.mag;
    const baseDef = element === "physical" ? actualTarget.def : (actualTarget.mag || 0) * 0.8;

    let rawDmg = Math.max(1, (baseAtk * 2.2 - baseDef) * powerMultiplier);

    // ตรวจสอบจุดอ่อน / ดูดซับธาตุ
    if (actualTarget.weakness?.includes(element)) rawDmg *= 1.5;
    if (actualTarget.absorb?.includes(element)) {
      const heal = Math.round(rawDmg);
      actualTarget.hp = Math.min(actualTarget.maxHp, actualTarget.hp + heal);
      this.logs.push(`${actualTarget.name_th || actualTarget.name} ดูดซับธาตุ ${element} ฟื้นฟู ${heal} HP!`);
      return { damage: -heal, target: actualTarget };
    }

    // กด Guard ลดดาเมจ 50%
    if (actualTarget.isGuarding) rawDmg *= 0.5;
    rawDmg *= guardInfo.multiplier;

    const finalDamage = Math.max(1, Math.round(rawDmg));
    actualTarget.hp = Math.max(0, actualTarget.hp - finalDamage);

    const rageStatus = this.addRageOnDamage(actualTarget, finalDamage);
    this.logs.push(`${attacker.name_th || attacker.name} โจมตี ${actualTarget.name_th || actualTarget.name} เสียหาย ${finalDamage} HP`);

    if (rageStatus.ready) {
      if (actualTarget.enemy_tier) {
        this.logs.push(`[คำเตือน!] ${actualTarget.enrage_ultimate?.warning_text || `${actualTarget.name_th || actualTarget.name} กำลังโกรธจัด!`}`);
      } else {
        this.logs.push(`★ ${actualTarget.name_th || actualTarget.name} พร้อมใช้งาน LIMIT BREAK แล้ว!`);
      }
    }

    return { damage: finalDamage, target: actualTarget, rageReady: rageStatus.ready };
  }

  /** ใช้ท่าไม้ตายและรีเซ็ตเกจความโกรธ */
  consumeLimitBreak(unit) {
    if (!unit.canUseLimitBreak) return false;
    unit.rage = 0;
    unit.canUseLimitBreak = false;
    return true;
  }
}

/**
 * ATB Battle System with Infernus (Backline Dragon Guardian) & enemy_tier AI
 * enemy_tier: common | elite | midboss | storyboss | superboss
 */
export class BattleSystem {
  constructor({ skills, items, limitBreaks = {}, onBanner, onEnd }) {
    this.skills = skills;
    this.items = items;
    this.limitBreaks = limitBreaks;
    this.onBanner = onBanner;
    this.onEnd = onEnd;

    this.party = [];
    this.enemies = [];
    this.activeActor = null;
    this.pausedForInput = false;
    this.animEffects = [];
    this.ended = false;
    this.isBoss = false;
    this.wingShieldTurns = 0;
    this.sanctuaryShieldTurns = 0;
    this.atkBuffTurns = 0;
    this.bonusGold = 0;
    this.vfxList = [];
    this.shakeTime = 0;
    this.shakeIntensity = 0;
  }

  start(activeParty, enemyList, isBoss = false) {
    this.isBoss = isBoss;
    this.ended = false;
    this.animEffects = [];
    this.vfxList = [];
    this.shakeTime = 0;
    this.shakeIntensity = 0;
    this.pausedForInput = false;
    this.activeActor = null;
    this.wingShieldTurns = 0;
    this.sanctuaryShieldTurns = 0;
    this.atkBuffTurns = 0;
    this.bonusGold = 0;

    this.party = activeParty.map((m) => ({
      ...m,
      side: "party",
      atb: Math.random() * 30 + 18,
      maxRage: m.maxRage || 100,
      rage: m.rage ?? m.lb ?? 50,
      lb: m.rage ?? m.lb ?? 50,
      canUseLimitBreak: Boolean(m.canUseLimitBreak || (m.rage ?? m.lb ?? 0) >= 100),
      isEnragedState: Boolean(m.isEnragedState),
      defending: false,
      status: null // e.g., "poison"
    }));

    this.enemies = enemyList.map((e, i) => ({
      ...e,
      uid: `${e.id}_${i}`,
      side: "enemy",
      enemy_tier: e.enemy_tier || (isBoss ? "storyboss" : "common"),
      maxHp: e.hp,
      hp: e.hp,
      atb: Math.random() * 25,
      enraged: false,
      defDownTurns: 0,
      blindTurns: 0
    }));

    const tierTag = this.enemies[0]?.enemy_tier ? ` [${this.enemies[0].enemy_tier.toUpperCase()}]` : "";
    this.onBanner(isBoss ? `บอสปรากฏตัว! ${this.enemies[0]?.name}${tierTag}` : `เข้าสู่การต่อสู้!${tierTag}`);
  }

  getLivingParty() { return this.party.filter((p) => p.hp > 0); }
  getLivingEnemies() { return this.enemies.filter((e) => e.hp > 0); }
  getGuardian() { return this.getLivingParty().find((p) => p.position === "back_dragon"); }
  selectEnemy(uid) {
    if (this.enemies.some((e) => e.uid === uid && e.hp > 0)) {
      this.selectedEnemyUid = uid;
      return true;
    }
    return false;
  }
  getSelectedEnemy() {
    const living = this.getLivingEnemies();
    if (!living.length) return null;
    const picked = living.find((e) => e.uid === this.selectedEnemyUid);
    if (picked) return picked;
    this.selectedEnemyUid = living[0].uid;
    return living[0];
  }

  getTurnOrderPreview() {
    const all = [...this.getLivingParty(), ...this.getLivingEnemies()];
    return all
      .map((u) => ({ unit: u, eta: Math.max(0, 100 - u.atb) / Math.max(4, u.spd) }))
      .sort((a, b) => a.eta - b.eta)
      .slice(0, 6)
      .map((x) => x.unit);
  }

  update(dt) {
    if (this.ended) return;
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);
    for (const fx of this.animEffects) {
      fx.timer -= dt;
      if (fx.vy !== undefined) {
        fx.y += fx.vy * dt;
        fx.vy += (fx.gravity ?? 150) * dt;
      } else {
        fx.y -= dt * 36;
      }
    }
    this.animEffects = this.animEffects.filter((fx) => fx.timer > 0);

    for (const v of this.vfxList) v.timer -= dt;
    this.vfxList = this.vfxList.filter((v) => v.timer > 0);

    for (const u of [...this.party, ...this.enemies]) {
      if (u.hitFlashTimer > 0) u.hitFlashTimer = Math.max(0, u.hitFlashTimer - dt);
      if (u.lungeTimer > 0) u.lungeTimer = Math.max(0, u.lungeTimer - dt);
    }

    if (this.pausedForInput) return;

    const units = [...this.getLivingParty(), ...this.getLivingEnemies()];
    let ready = null;
    for (const u of units) {
      const rate = 14 + u.spd * 1.45;
      u.atb = Math.min(100, u.atb + rate * dt);
      if (u.atb >= 100 && !ready) ready = u;
    }

    if (ready) {
      ready.defending = false;
      if (ready.side === "party") {
        // Poison tick if afflicted
        if (ready.status === "poison") {
          const pdmg = Math.max(4, Math.round(ready.maxHp * 0.05));
          ready.hp = Math.max(1, ready.hp - pdmg);
          this.triggerHitFlash(ready, 0.12);
          const c = this.getUnitCoords(ready);
          this.spawnText(`-${pdmg} พิษ`, c.x, c.y - 36, "#c084fc", { scale: 1.05 });
        }
        this.activeActor = ready;
        this.pausedForInput = true;
        this.onBanner(`เทิร์นของ ${ready.name}`);
      } else {
        this.executeEnemyAI(ready);
      }
    }
  }

  triggerShake(intensity = 5, duration = 0.16) {
    this.shakeIntensity = Math.max(this.shakeIntensity, intensity);
    this.shakeTime = Math.max(this.shakeTime, duration);
  }

  spawnVfx(kind, x, y, color = "#fde047", size = 44) {
    const dur = kind === "ring" ? 0.45 : kind === "burst" ? 0.36 : 0.24;
    this.vfxList.push({ kind, x, y, color, size, timer: dur, maxTimer: dur });
  }

  triggerHitFlash(unit, duration = 0.12) {
    if (unit) unit.hitFlashTimer = duration;
  }

  triggerLunge(unit, duration = 0.24) {
    if (!unit) return;
    unit.lungeTimer = duration;
    unit.lungeMax = duration;
    unit.lungeDir = unit.side === "party" ? 1 : -1;
  }

  getElementVfxColor(element) {
    if (!element) return "#7dd3fc";
    if (element.includes("fire")) return "#fb923c";
    if (element.includes("ice")) return "#67e8f9";
    if (element.includes("lightning")) return "#fde047";
    if (element.includes("light")) return "#fef08a";
    if (element.includes("dark")) return "#c084fc";
    if (element.includes("heal")) return "#4ade80";
    return "#f8fafc";
  }

  spawnText(text, x, y, color = "#f8fafc", opts = {}) {
    const maxTimer = opts.duration ?? 1.05;
    this.animEffects.push({
      text,
      x,
      y,
      color,
      timer: maxTimer,
      maxTimer,
      scale: opts.scale ?? 1.0,
      isCrit: Boolean(opts.isCrit),
      vy: opts.vy ?? (opts.isCrit ? -92 : -64),
      gravity: opts.gravity ?? 125
    });
  }

  getUnitCoords(unit) {
    if (unit.side === "party") {
      const isDragon = unit.position === "back_dragon";
      const frontList = this.party.filter((p) => p.position !== "back_dragon");
      if (isDragon) return { x: 150, y: 310 };
      const idx = frontList.indexOf(unit);
      return { x: 310, y: 195 + idx * 115 };
    }
    const idx = this.enemies.indexOf(unit);
    const total = this.enemies.length;
    const startY = total === 1 ? 265 : total === 2 ? 205 : 145;
    return { x: 960 - (idx % 2) * 140, y: startY + idx * 145 };
  }

  calcDamage(atk, def, mult = 1.0, target = null, attackerSide = "party", element = null) {
    const buff = attackerSide === "party" && this.atkBuffTurns > 0 ? 1.25 : 1.0;
    const effDef = target?.defDownTurns > 0 ? def * 0.7 : def;
    const raw = Math.max(6, Math.round((atk * 1.6 * buff - effDef * 0.55) * mult));
    let dmg = Math.max(1, Math.round(raw * (0.9 + Math.random() * 0.2)));
    if (target) {
      if (target.defending) dmg = Math.round(dmg * 0.5);
      if (target.side === "party" && this.sanctuaryShieldTurns > 0) dmg = Math.round(dmg * 0.5);
      else if (target.side === "party" && this.wingShieldTurns > 0) dmg = Math.round(dmg * 0.65);
      if (target.position === "back_dragon") dmg = Math.round(dmg * 0.65);
      if (element && target.element_resist?.[element]) {
        dmg = Math.round(dmg * (1 - target.element_resist[element]));
      }
    }
    return dmg;
  }

  applyDamageToPartyUnit(target, rawDmg, label = "", isAoe = false) {
    const guardian = this.getGuardian();
    let dmg = rawDmg;
    const lowHpCover = guardian && target !== guardian && (target.hp / target.maxHp) < 0.3 && Math.random() < 0.3;
    if (guardian && target !== guardian && (this.wingShieldTurns > 0 || lowHpCover)) {
      const ratio = lowHpCover ? 0.5 : 0.3;
      const absorbed = Math.round(dmg * ratio);
      dmg -= absorbed;
      guardian.hp = Math.max(1, guardian.hp - Math.round(absorbed * 0.7));
      const gc = this.getUnitCoords(guardian);
      this.spawnText(lowHpCover ? "ปีกเพลิงคุ้มครอง!" : `รับแทน -${Math.round(absorbed * 0.7)}`, gc.x, gc.y - 44, "#fb923c");
      audio.playSfx("dragon_wing");
    }
    target.hp = Math.max(0, target.hp - dmg);
    const boostedDmg = Math.round(dmg * (target.rage_gain_mult || 1.0));
    const rageRes = addRageOnDamage(target, boostedDmg, isAoe);
    target.lb = target.rage;
    const c = this.getUnitCoords(target);
    this.triggerHitFlash(target, 0.14);
    this.spawnVfx(label === "!!" ? "ring" : "slash", c.x, c.y, label === "!!" ? "#c084fc" : "#ff6b81", label === "!!" ? 64 : 38);
    if (label === "!!") {
      this.triggerShake(10, 0.30);
    } else if (label === "!") {
      this.triggerShake(5, 0.16);
    }
    this.spawnText(`-${dmg}${label}`, c.x, c.y - 36, label === "!!" ? "#fde047" : "#ff6b81", { isCrit: label === "!!", scale: label === "!!" ? 1.45 : 1.05 });
    if (rageRes.ready) {
      this.spawnText("LIMIT READY!", c.x, c.y - 58, "#fde047", { scale: 1.2, isCrit: true });
      audio.playSfx("rage_ready");
    }
    return dmg;
  }

  getEnrageUltimateFor(enemy) {
    if (enemy.enrage_ultimate) return enemy.enrage_ultimate;
    const id = (enemy.id || "").toLowerCase();
    if (id.includes("malcor_phase_3") || id.includes("malcor_phase3")) {
      return this.enrageUltimates?.malcor_phase3 || null;
    }
    if (id.includes("aurelius_100f")) {
      return this.enrageUltimates?.aurelius_100f || null;
    }
    return null;
  }

  /**
   * AI driven by enemy_tier: common | elite | midboss | quest_boss | bounty_boss | storyboss | superboss
   */
  executeEnemyAI(enemy) {
    enemy.atb = 0;
    this.triggerLunge(enemy, 0.24);
    const living = this.getLivingParty();
    if (!living.length) return this.checkOutcome();

    // Release telegraphed Enrage Ultimate when charge completes
    if (enemy.chargingUltimate) {
      enemy.chargeTurnsLeft -= 1;
      if (enemy.chargeTurnsLeft <= 0) {
        const ult = enemy.chargingUltimate;
        enemy.chargingUltimate = null;
        if (ult.id === "ult_dimensional_rift") {
          for (const p of living) {
            const protectedByShield = this.sanctuaryShieldTurns > 0 || this.wingShieldTurns > 0 || p.defending;
            if (protectedByShield) {
              const dmg = this.calcDamage(enemy.atk, p.def, 1.35, p, "enemy");
              this.applyDamageToPartyUnit(p, dmg, " (ต้านทาน!)", true);
            } else {
              const targetHp = Math.max(1, Math.floor(p.maxHp * 0.1));
              const diff = Math.max(0, p.hp - targetHp);
              p.hp = targetHp;
              const rageRes = addRageOnDamage(p, diff);
              p.lb = p.rage;
              const c = this.getUnitCoords(p);
              this.spawnText(`-${diff} (10% HP!)`, c.x, c.y - 40, "#c084fc");
              if (rageRes.ready) this.spawnText("LIMIT READY!", c.x, c.y - 62, "#fde047");
            }
          }
          this.onBanner(`⚠ ${enemy.name} ใช้ [${ult.name_th}]!`);
        } else {
          let targets = living;
          if (ult.target === "front_row") {
            const front = living.filter((p) => p.position !== "back_dragon");
            targets = front.length ? front : living;
          } else if (ult.target === "single_lowest_hp") {
            targets = [[...living].sort((a, b) => a.hp - b.hp)[0]];
          } else if (ult.target === "single_highest_atk") {
            targets = [[...living].sort((a, b) => b.atk - a.atk)[0]];
          }
          for (const p of targets) {
            const dmg = this.calcDamage(enemy.atk, p.def, ult.power_multiplier || 3.5, p, "enemy");
            this.applyDamageToPartyUnit(p, dmg, "!!", true);
          }
          this.onBanner(`⚠ ${enemy.name} ปลดปล่อย [${ult.name_th}]!`);
        }
        if (this.wingShieldTurns > 0) this.wingShieldTurns -= 1;
        if (this.sanctuaryShieldTurns > 0) this.sanctuaryShieldTurns -= 1;
        if (this.atkBuffTurns > 0) this.atkBuffTurns -= 1;
        return this.checkOutcome();
      }
      this.onBanner(`⚠ ${enemy.chargingUltimate.warning_text}`);
      return;
    }

    const front = living.filter((p) => p.position !== "back_dragon");
    const singlePool = front.length && Math.random() < 0.8 ? front : living;
    const singleTarget = singlePool[Math.floor(Math.random() * singlePool.length)];
    const hpRatio = enemy.hp / enemy.maxHp;
    const tier = enemy.enemy_tier || "common";
    const isBossTier = ["midboss", "quest_boss", "bounty_boss", "storyboss", "superboss"].includes(tier);

    if (isBossTier && !enemy.enraged && hpRatio < 0.4) {
      enemy.enraged = true;
      enemy.atk = Math.round(enemy.atk * 1.2);
      const ec = this.getUnitCoords(enemy);
      this.spawnText("RAGE!", ec.x, ec.y - 58, "#f97316");
      const ult = this.getEnrageUltimateFor(enemy);
      if (ult) {
        enemy.chargingUltimate = ult;
        enemy.chargeTurnsLeft = ult.charge_turns || 1;
        this.spawnText("CHARGING!", ec.x, ec.y - 82, "#fde047");
        this.onBanner(`⚠ ${ult.warning_text}`);
        return;
      }
      this.onBanner(`${enemy.name} [${tier}] เข้าสู่โหมดคลุ้มคลั่ง (RAGE)!`);
    }

    // Periodic re-telegraph for pinnacle bosses while enraged
    if (enemy.enraged && (tier === "storyboss" || tier === "superboss") && Math.random() < 0.25) {
      const ult = this.getEnrageUltimateFor(enemy);
      if (ult) {
        enemy.chargingUltimate = ult;
        enemy.chargeTurnsLeft = ult.charge_turns || 1;
        const ec = this.getUnitCoords(enemy);
        this.spawnText("CHARGING!", ec.x, ec.y - 68, "#fde047");
        this.onBanner(`⚠ ${ult.warning_text}`);
        return;
      }
    }

    const enemyElement = enemy.attack_element || enemy.element || enemy.absorb?.[0] ||
      ((enemy.id || "").includes("flame") || (enemy.id || "").includes("lava") || (enemy.id || "").includes("infernus") ? "fire"
        : (enemy.id || "").includes("malcor") ? "dark" : "physical");

    if (enemy.blindTurns > 0) {
      enemy.blindTurns -= 1;
      if (Math.random() < 0.4) {
        const sc = this.getUnitCoords(singleTarget);
        this.spawnText("MISS!", sc.x, sc.y - 36, "#94a3b8");
        this.onBanner(`${enemy.name} ตาพร่าจากควัน — โจมตีพลาด!`);
        if (this.wingShieldTurns > 0) this.wingShieldTurns -= 1;
        if (this.sanctuaryShieldTurns > 0) this.sanctuaryShieldTurns -= 1;
        if (this.atkBuffTurns > 0) this.atkBuffTurns -= 1;
        return;
      }
    }
    if (enemy.defDownTurns > 0) enemy.defDownTurns -= 1;

    if (tier === "superboss" && Math.random() < 0.45) {
      // AoE ultimate + haste
      for (const p of living) {
        const dmg = this.calcDamage(enemy.atk, p.def, 1.1, p, "enemy", enemyElement);
        this.applyDamageToPartyUnit(p, dmg, "", true);
      }
      enemy.atb = 25;
      this.onBanner(`${enemy.name} [SUPERBOSS] ปล่อยมหาเวทกวาดทั้งทีม!`);
    } else if ((tier === "storyboss" || tier === "midboss" || tier === "quest_boss" || tier === "bounty_boss") && Math.random() < 0.38) {
      for (const p of living) {
        const dmg = this.calcDamage(enemy.atk, p.def, 0.8, p, "enemy", enemyElement);
        this.applyDamageToPartyUnit(p, dmg, "", true);
      }
      this.onBanner(`${enemy.name} [${tier.toUpperCase()}] โจมตีหมู่!`);
    } else if (tier === "elite" && Math.random() < 0.35) {
      const dmg = this.calcDamage(enemy.atk, singleTarget.def, 1.25, singleTarget, "enemy", enemyElement);
      this.applyDamageToPartyUnit(singleTarget, dmg, "!");
      if (Math.random() < 0.4) singleTarget.status = "poison";
      this.onBanner(`${enemy.name} [ELITE] โจมตีรุนแรงใส่ ${singleTarget.name} -${dmg}`);
    } else {
      const dmg = this.calcDamage(enemy.atk, singleTarget.def, 1.0, singleTarget, "enemy", enemyElement);
      this.applyDamageToPartyUnit(singleTarget, dmg);
      this.onBanner(`${enemy.name} โจมตี ${singleTarget.name} -${dmg}`);
    }

    if (this.wingShieldTurns > 0) this.wingShieldTurns -= 1;
    if (this.sanctuaryShieldTurns > 0) this.sanctuaryShieldTurns -= 1;
    if (this.atkBuffTurns > 0) this.atkBuffTurns -= 1;
    this.checkOutcome();
  }

  getAvailableSkills(actor) {
    if (!actor) return [];
    return (actor.skills || [])
      .map((id) => this.skills.find((s) => s.id === id))
      .filter(Boolean);
  }

  getAvailableTechs(actor) {
    if (!actor) return [];
    const living = this.getLivingParty();
    const livingIds = new Set(living.map((p) => p.id));
    const list = this.skills
      .filter(
        (s) => (s.type === "dual_tech" || s.type === "triple_tech") &&
          s.actors.includes(actor.id) &&
          s.actors.every((id) => livingIds.has(id))
      )
      .map((s) => {
        const mpCost = s.mp_each ?? s.mp ?? 20;
        const canAfford = s.actors.every((aid) => {
          const member = living.find((p) => p.id === aid);
          return member && member.mp >= mpCost;
        });
        return { ...s, mp: mpCost, canAfford };
      });
    const lb = this.getAvailableLimitBreak(actor);
    if (lb) list.unshift({ ...lb, canAfford: true });
    return list;
  }

  getAvailableLimitBreak(actor) {
    if (!actor) return null;
    const def = this.limitBreaks?.[actor.id];
    if (!def || !(actor.canUseLimitBreak || (actor.rage ?? actor.lb ?? 0) >= 100)) return null;
    return {
      ...def,
      name: `★ LIMIT: ${def.name_th}`,
      isLimitBreak: true,
      mp: 0
    };
  }

  performAction(cmd, payload = null) {
    if (!this.pausedForInput || !this.activeActor || this.ended) return false;
    const actor = this.activeActor;
    const livingEnemies = this.getLivingEnemies();
    if (!livingEnemies.length) return false;

    if (cmd === "attack") {
      const target = this.getSelectedEnemy();
      const isCrit = Math.random() < 0.16;
      const baseDmg = this.calcDamage(actor.atk, target.def, actor.position === "back_dragon" ? 0.95 : 1.05, target, "party");
      const dmg = isCrit ? Math.round(baseDmg * 1.45) : baseDmg;
      target.hp = Math.max(0, target.hp - dmg);
      actor.rage = Math.min(actor.maxRage || 100, (actor.rage ?? actor.lb ?? 0) + Math.round(12 * (actor.rage_gain_mult || 1)));
      actor.lb = actor.rage;
      if (actor.rage >= (actor.maxRage || 100)) {
        actor.canUseLimitBreak = true;
        audio.playSfx("rage_ready");
      }
      audio.playSfx("attack_slash");
      this.triggerLunge(actor, 0.24);
      this.triggerHitFlash(target, 0.13);
      const c = this.getUnitCoords(target);
      this.spawnVfx("slash", c.x, c.y, isCrit ? "#fde047" : "#f8fafc", isCrit ? 58 : 42);
      this.triggerShake(isCrit ? 5.5 : 2, isCrit ? 0.16 : 0.08);
      this.spawnText(isCrit ? `-${dmg} CRIT!` : `-${dmg}`, c.x, c.y - 40, isCrit ? "#fde047" : "#f8fafc", { isCrit, scale: isCrit ? 1.45 : 1.05 });
      this.onBanner(`${actor.name} โจมตี ${target.name} -${dmg}${isCrit ? " (CRIT!)" : ""}`);
    } else if (cmd === "skill" || cmd === "tech") {
      const skill = payload;
      if (!skill) return false;
      if (skill.isLimitBreak) {
        actor.canUseLimitBreak = true;
        consumeLimitBreak(actor);
        actor.lb = 0;
        audio.playSfx("limit_break");
        this.triggerLunge(actor, 0.30);
        this.triggerShake(10, 0.32);
        if (skill.type === "damage_all") {
          for (const t of livingEnemies) {
            if (t.enraged) {
              t.enraged = false;
              t.atk = Math.max(1, Math.round(t.atk / 1.2));
            }
            const dmg = this.calcDamage(Math.max(actor.atk, actor.mag), t.def, skill.power_multiplier || 4.2, t, "party");
            t.hp = Math.max(0, t.hp - dmg);
            this.triggerHitFlash(t, 0.18);
            const c = this.getUnitCoords(t);
            this.spawnVfx("ring", c.x, c.y, "#fde047", 72);
            this.spawnText(`-${dmg} LIMIT!`, c.x, c.y - 48, "#fde047", { isCrit: true, scale: 1.5 });
          }
          this.onBanner(`★ ${actor.name} ปลดปล่อย [${skill.name_th}] ล้างบัฟศัตรูทั้งหมด!`);
        } else if (skill.type === "damage_single") {
          const t = this.getSelectedEnemy();
          if (t) {
            const dmg = this.calcDamage(Math.max(actor.atk, actor.mag), t.def, skill.power_multiplier || skill.power || 4.5, t, "party");
            t.hp = Math.max(0, t.hp - dmg);
            this.triggerHitFlash(t, 0.18);
            const c = this.getUnitCoords(t);
            this.spawnVfx("ring", c.x, c.y, "#fde047", 78);
            this.spawnText(`-${dmg} LIMIT!`, c.x, c.y - 48, "#fde047", { isCrit: true, scale: 1.5 });
          }
          this.onBanner(`★ ${actor.name} ปลดปล่อย [${skill.name_th}]!`);
        } else if (skill.type === "party_support") {
          this.sanctuaryShieldTurns = 2;
          for (const p of this.getLivingParty()) {
            p.hp = p.maxHp;
            p.status = null;
            const c = this.getUnitCoords(p);
            this.spawnVfx("ring", c.x, c.y, "#4ade80", 60);
            this.spawnText("MAX HP + SHIELD 50%!", c.x, c.y - 40, "#4ade80", { isCrit: true, scale: 1.15 });
          }
          this.onBanner(`★ ${actor.name} ปลดปล่อย [${skill.name_th}] ฟื้น 100% + เกราะ 50% (2 เทิร์น)!`);
        }
        actor.atb = 0;
        this.activeActor = null;
        this.pausedForInput = false;
        this.checkOutcome();
        return true;
      }
      // Check & deduct MP: Dual/Triple Techs require mp_each from ALL participating members
      if ((skill.type === "dual_tech" || skill.type === "triple_tech") && Array.isArray(skill.actors)) {
        const mpEach = skill.mp_each ?? skill.mp ?? 20;
        const living = this.getLivingParty();
        const participants = skill.actors.map((aid) => living.find((p) => p.id === aid));
        if (participants.some((m) => !m || m.mp < mpEach)) {
          this.onBanner(`MP ของสมาชิกที่ร่วมท่า ${skill.name} ไม่พอ (${mpEach} MP/คน)!`);
          return false;
        }
        for (const m of participants) m.mp -= mpEach;
      } else {
        if (actor.mp < skill.mp) {
          this.onBanner(`MP ไม่พอสำหรับ ${skill.name}!`);
          return false;
        }
        actor.mp -= skill.mp;
      }

      if (skill.effect === "safe_flee") {
        if (this.isBoss) {
          this.onBanner("ไม่สามารถอพยพหนีจากบอสได้!");
          return false;
        }
        audio.playSfx("dragon_wing");
        this.ended = true;
        this.pausedForInput = false;
        this.onEnd({ result: "flee", party: this.party });
        return true;
      } else if (skill.effect === "wing_shield") {
        this.wingShieldTurns = 4;
        audio.playSfx("dragon_wing");
        const c = this.getUnitCoords(actor);
        this.spawnText("เกราะปีกเพลิง!", c.x, c.y - 44, "#fb923c");
        this.onBanner(`${actor.name} ใช้ ${skill.name}! ลดดาเมจทั้งทีม + คุ้มครองแนวหน้า`);
      } else if (skill.effect === "warmth_heal_cleanse") {
        audio.playSfx("heal");
        for (const p of this.getLivingParty()) {
          const heal = (skill.heal || 70) + Math.round(actor.mag * 0.6);
          p.hp = Math.min(p.maxHp, p.hp + heal);
          p.status = null;
          const c = this.getUnitCoords(p);
          this.spawnText(`+${heal} ล้างสถานะ`, c.x, c.y - 36, "#5eeea0");
        }
        this.onBanner(`${actor.name} ใช้ ${skill.name}! ฟื้นฟู HP และล้างสถานะทั้งทีม`);
      } else if (skill.effect === "roar_haste") {
        this.atkBuffTurns = 4;
        audio.playSfx("dragon_wing");
        for (const p of this.getLivingParty()) {
          p.atb = Math.min(100, p.atb + 30);
          const c = this.getUnitCoords(p);
          this.spawnText("ATK+ / ATB+", c.x, c.y - 36, "#facc15");
        }
        this.onBanner(`${actor.name} ใช้ ${skill.name}! บัฟ ATK และเร่งเกจ ATB ทั้งทีม!`);
      } else if (skill.effect === "heal_all") {
        audio.playSfx("heal");
        for (const p of this.getLivingParty()) {
          const heal = skill.heal + Math.round(actor.mag * 0.6);
          p.hp = Math.min(p.maxHp, p.hp + heal);
          const c = this.getUnitCoords(p);
          this.spawnText(`+${heal}`, c.x, c.y - 36, "#5eeea0");
        }
        this.onBanner(`${actor.name} ใช้ ${skill.name} ฟื้นพลังทั้งทีม!`);
      } else if (skill.effect === "heal_one") {
        audio.playSfx("heal");
        const injured = [...this.getLivingParty()].sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
        const heal = skill.heal + Math.round(actor.mag * 0.8);
        injured.hp = Math.min(injured.maxHp, injured.hp + heal);
        const c = this.getUnitCoords(injured);
        this.spawnText(`+${heal}`, c.x, c.y - 36, "#5eeea0");
        this.onBanner(`${actor.name} ใช้ ${skill.name} ใส่ ${injured.name} +${heal}`);
      } else if (skill.effect === "steal_item_or_gold") {
        const t = this.getSelectedEnemy();
        const stolen = Math.max(15, Math.round((t.gold || 30) * 0.6));
        this.bonusGold = (this.bonusGold || 0) + stolen;
        const c = this.getUnitCoords(t);
        this.spawnText(`+${stolen}G!`, c.x, c.y - 42, "#fde047");
        audio.playSfx("menu_confirm");
        this.onBanner(`${actor.name} ใช้ ${skill.name} ฉกได้ ${stolen}G จาก ${t.name}!`);
      } else if (skill.effect === "blind_all_enemies") {
        for (const t of livingEnemies) {
          t.blindTurns = 3;
          const c = this.getUnitCoords(t);
          this.spawnText("BLIND!", c.x, c.y - 42, "#cbd5e1");
        }
        audio.playSfx("magic_cast");
        this.onBanner(`${actor.name} ใช้ ${skill.name}! ศัตรูตาพร่า 3 เทิร์น`);
      } else {
        const atkStat = skill.type === "dragon" || skill.type === "magic" ? actor.mag : Math.max(actor.atk, actor.mag);
        const targets = skill.target === "all_enemies" ? livingEnemies : [this.getSelectedEnemy()];
        const vfxCol = this.getElementVfxColor(skill.element);
        const isBig = skill.type === "dual_tech" || skill.type === "triple_tech";
        this.triggerLunge(actor, 0.26);
        let hitWeak = false;
        let totalDealt = 0;
        for (const t of targets) {
          const isWeak = Boolean(skill.element && t.weakness?.some((w) => skill.element.includes(w)));
          const mult = (skill.power || 1.5) * (isWeak ? 1.5 : 1.0);
          if (isWeak) hitWeak = true;
          const dmg = this.calcDamage(atkStat, t.def, mult, t, "party");
          t.hp = Math.max(0, t.hp - dmg);
          totalDealt += dmg;
          this.triggerHitFlash(t, 0.14);
          if (skill.effect === "def_down_2turns") {
            t.defDownTurns = 2;
            const dc = this.getUnitCoords(t);
            this.spawnText("DEF↓", dc.x, dc.y - 62, "#fbbf24");
          } else if (skill.effect === "def_mag_down_3turns") {
            t.defDownTurns = 3;
            const dc = this.getUnitCoords(t);
            this.spawnText("DEF/MAG↓", dc.x, dc.y - 62, "#c084fc");
          }
          const c = this.getUnitCoords(t);
          this.spawnVfx(isBig ? "ring" : (skill.type === "magic" || skill.type === "dragon" ? "burst" : "slash"), c.x, c.y, isWeak ? "#fde047" : vfxCol, isBig ? 68 : 48);
          this.spawnText(
            isWeak ? `-${dmg} WEAK!` : `-${dmg}`,
            c.x,
            c.y - 42,
            isWeak ? "#fde047" : (skill.type === "triple_tech" ? "#fde047" : "#7dd3fc"),
            { isCrit: isWeak || isBig, scale: isWeak || isBig ? 1.38 : 1.08 }
          );
        }
        this.triggerShake(isBig ? 8 : (hitWeak ? 5 : 2.5), isBig ? 0.24 : (hitWeak ? 0.16 : 0.10));
        if (skill.type === "drain" && totalDealt > 0) {
          const siphon = Math.max(1, Math.round(totalDealt * 0.5));
          actor.hp = Math.min(actor.maxHp, actor.hp + siphon);
          const ac = this.getUnitCoords(actor);
          this.spawnVfx("burst", ac.x, ac.y, "#4ade80", 36);
          this.spawnText(`+${siphon}`, ac.x, ac.y - 36, "#4ade80", { scale: 1.1 });
        }
        audio.playSfx(hitWeak ? "weakness_hit" : "magic_cast");
        this.onBanner(`${actor.name} ใช้ ${skill.name}${hitWeak ? " (ติดจุดอ่อน 1.5x!)" : "!"}`);
      }
    } else if (cmd === "item") {
      const item = payload;
      if (!item || item.qty <= 0) return false;
      item.qty -= 1;
      if (item.effect === "heal_hp") {
        const injured = [...this.getLivingParty()].sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
        injured.hp = Math.min(injured.maxHp, injured.hp + item.value);
        const c = this.getUnitCoords(injured);
        this.spawnText(`+${item.value}`, c.x, c.y - 36, "#5eeea0");
      } else if (item.effect === "heal_mp") {
        actor.mp = Math.min(actor.maxMp, actor.mp + item.value);
      } else if (item.effect === "heal_party") {
        for (const p of this.getLivingParty()) {
          p.hp = Math.min(p.maxHp, p.hp + item.value);
        }
      } else if (item.effect === "revive" || item.effect === "revive_50pct") {
        const fallen = this.party.find((p) => p.hp <= 0);
        if (fallen) {
          fallen.hp = Math.max(1, Math.round(fallen.maxHp * (item.value || 0.5)));
          const c = this.getUnitCoords(fallen);
          this.spawnText("REVIVE!", c.x, c.y - 36, "#facc15");
        }
      } else if (item.effect === "full_hp_mp") {
        actor.hp = actor.maxHp;
        actor.mp = actor.maxMp;
        const c = this.getUnitCoords(actor);
        this.spawnText("MAX HP/MP!", c.x, c.y - 36, "#5eeea0");
      } else if (item.effect === "cleanse_poison") {
        for (const p of this.getLivingParty()) {
          if (p.status === "poison") p.status = null;
        }
        const c = this.getUnitCoords(actor);
        this.spawnText("ล้างพิษ!", c.x, c.y - 36, "#5eeea0");
      } else if (item.effect === "add_rage_50") {
        actor.rage = Math.min(actor.maxRage || 100, (actor.rage ?? actor.lb ?? 0) + 50);
        actor.lb = actor.rage;
        if (actor.rage >= (actor.maxRage || 100)) actor.canUseLimitBreak = true;
        const c = this.getUnitCoords(actor);
        this.spawnText(actor.canUseLimitBreak ? "RAGE 100% ★LB!" : "+50 RAGE!", c.x, c.y - 36, "#fde047");
      }
      this.onBanner(`ใช้ ${item.name}`);
    } else if (cmd === "defend") {
      actor.defending = true;
      actor.mp = Math.min(actor.maxMp, actor.mp + 6);
      this.onBanner(`${actor.name} ตั้งรับ (+6 MP)`);
    } else if (cmd === "flee") {
      if (this.isBoss) {
        this.onBanner("ไม่สามารถหลบหนีจากบอสได้!");
        return false;
      }
      this.ended = true;
      this.pausedForInput = false;
      this.onEnd({ result: "flee", party: this.party });
      return true;
    }

    actor.atb = 0;
    this.activeActor = null;
    this.pausedForInput = false;
    this.checkOutcome();
    return true;
  }

  checkOutcome() {
    if (this.ended) return;
    if (this.getLivingEnemies().length === 0) {
      this.ended = true;
      this.pausedForInput = false;
      const exp = this.enemies.reduce((s, e) => s + (e.exp || 20), 0);
      const gold = this.enemies.reduce((s, e) => s + (e.gold || 15), 0);
      this.onEnd({ result: "win", exp, gold, party: this.party, isBoss: this.isBoss });
    } else if (this.getLivingParty().length === 0) {
      this.ended = true;
      this.pausedForInput = false;
      this.onEnd({ result: "lose", party: this.party });
    }
  }
}
