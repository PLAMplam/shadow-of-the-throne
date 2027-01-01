/**
 * engine/npc_system.js
 * Eldoria Town NPC Day/Night Schedule + Ambient Chatter Controller (Batch U3)
 */

const ROLE_COLORS = {
  merchant: "#f59e0b",
  blacksmith: "#fb7185",
  villager: "#34d399",
  guard: "#60a5fa",
  cleric: "#fef08a",
  default: "#cbd5e1"
};

function parseHHMM(str) {
  const [h, m] = String(str || "00:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

export class NpcSystem {
  constructor() {
    this.data = null;
    this.npcs = [];
    this.gameMinutes = 8 * 60; // Start at 08:00 (morning)
    this.chatterCooldowns = new Map();
    this.activeChatter = null; // { npcId, lines, lineIdx, timer, x, y }
    this.doorStates = { shop_general_01: "door_open", house_west_01: "door_open" };
    this.lightStates = { forge_light: "on", home_light: "off", lantern: "off" };
  }

  async load(url = "./data/npc_schedules.json") {
    try {
      const res = await fetch(url);
      if (!res.ok) return false;
      const json = await res.json();
      const root = json.npc_schedules || json;
      this.data = root;
      this.npcs = (root.npcs || []).map((def) => {
        const startWp = def.schedules?.morning?.waypoints?.[0] || { x: 10, y: 8, facing: "down", wait: 1 };
        return {
          ...def,
          shortName: (def.name || def.id).split(" (")[0],
          worldX: startWp.x,
          worldY: startWp.y,
          facing: startWp.facing || "down",
          wpIdx: 0,
          waitTimer: startWp.wait || 1.5,
          lastPeriod: "morning",
          bubbleIcon: startWp.state?.bubble_icon || "",
          lanternOn: startWp.state?.lantern === "on"
        };
      });
      return true;
    } catch {
      return false;
    }
  }

  getClockText() {
    const total = ((Math.floor(this.gameMinutes) % 1440) + 1440) % 1440;
    const h = String(Math.floor(total / 60)).padStart(2, "0");
    const m = String(total % 60).padStart(2, "0");
    return `${h}:${m}`;
  }

  getPeriod() {
    const m = ((this.gameMinutes % 1440) + 1440) % 1440;
    const periods = this.data?.meta?.periods;
    if (!periods) {
      if (m >= 360 && m <= 719) return "morning";
      if (m >= 720 && m <= 1079) return "afternoon";
      if (m >= 1080 && m <= 1319) return "evening";
      return "night";
    }
    for (const [key, range] of Object.entries(periods)) {
      const s = parseHHMM(range.start);
      const e = parseHHMM(range.end);
      if (s <= e) {
        if (m >= s && m <= e) return key;
      } else {
        if (m >= s || m <= e) return key;
      }
    }
    return "morning";
  }

  syncToTimeOfDay(timeOfDay) {
    if (timeOfDay === "night") this.gameMinutes = 22 * 60 + 30;
    else this.gameMinutes = 9 * 60;
    const period = this.getPeriod();
    for (const npc of this.npcs) {
      const sched = npc.schedules?.[period];
      const wp = sched?.waypoints?.[0];
      if (wp) {
        npc.lastPeriod = period;
        npc.wpIdx = 0;
        npc.waitTimer = wp.wait || 1;
        this.applyState(npc, wp.state);
      }
    }
  }

  applyState(npc, st) {
    if (!st) return;
    if (st.bubble_icon !== undefined) npc.bubbleIcon = st.bubble_icon;
    if (st.lantern !== undefined) npc.lanternOn = st.lantern === "on";
    if (st.shop_door) this.doorStates[npc.shop_id || "shop_general_01"] = st.shop_door;
    if (st.home_door) this.doorStates[npc.home_id || "house_west_01"] = st.home_door;
    if (st.forge_light) this.lightStates.forge_light = st.forge_light;
    if (st.home_light) this.lightStates.home_light = st.home_light;
    if (st.lantern) this.lightStates.lantern = st.lantern;
  }

  toMapCoords(wx, wy, map) {
    const cols = map?.cols || 20;
    const rows = map?.rows || 11;
    const mx = 1.5 + (wx / 36) * Math.max(1, cols - 3);
    const my = 1.5 + (wy / 18) * Math.max(1, rows - 3);
    return { x: Math.max(1.2, Math.min(cols - 1.2, mx)), y: Math.max(1.2, Math.min(rows - 1.2, my)) };
  }

  update(dt, player, map, onPeriodChange = null) {
    if (!this.npcs.length) return;
    const prevPeriod = this.getPeriod();
    // 1 real minute (60s) = 1 in-game hour (60 game minutes) => 1 game minute per real second
    this.gameMinutes = (this.gameMinutes + dt) % 1440;
    const period = this.getPeriod();
    if (period !== prevPeriod && onPeriodChange) onPeriodChange(period);

    // Tick ambient chatter cooldowns
    for (const [k, v] of this.chatterCooldowns.entries()) {
      if (v - dt <= 0) this.chatterCooldowns.delete(k);
      else this.chatterCooldowns.set(k, v - dt);
    }

    // Advance active chatter lines
    if (this.activeChatter) {
      this.activeChatter.timer -= dt;
      if (this.activeChatter.timer <= 0) {
        this.activeChatter.lineIdx += 1;
        if (this.activeChatter.lineIdx >= this.activeChatter.lines.length) {
          this.activeChatter = null;
        } else {
          this.activeChatter.timer = 2.8;
        }
      }
    }

    // Move NPCs along schedule waypoints
    for (const npc of this.npcs) {
      const sched = npc.schedules?.[period];
      const wps = sched?.waypoints || [];
      if (!wps.length) continue;

      if (npc.lastPeriod !== period) {
        npc.lastPeriod = period;
        npc.wpIdx = 0;
        npc.waitTimer = 0.2;
      }

      const target = wps[npc.wpIdx % wps.length];
      const dx = target.x - npc.worldX;
      const dy = target.y - npc.worldY;
      const dist = Math.hypot(dx, dy);

      if (dist > 0.15) {
        const speed = 2.4;
        npc.worldX += (dx / dist) * Math.min(dist, speed * dt);
        npc.worldY += (dy / dist) * Math.min(dist, speed * dt);
        if (Math.abs(dx) > Math.abs(dy)) npc.facing = dx > 0 ? "right" : "left";
        else npc.facing = dy > 0 ? "down" : "up";
      } else {
        npc.worldX = target.x;
        npc.worldY = target.y;
        npc.facing = target.facing || npc.facing;
        this.applyState(npc, target.state);
        npc.waitTimer -= dt;
        if (npc.waitTimer <= 0) {
          if (npc.wpIdx + 1 < wps.length) {
            npc.wpIdx += 1;
          } else if (sched.loop) {
            npc.wpIdx = 0;
          }
          npc.waitTimer = wps[npc.wpIdx]?.wait || 2.5;
        }
      }

      // Check ambient chatter proximity trigger against player
      if (!this.activeChatter && player && map && Array.isArray(npc.ambient_chatter)) {
        const pos = this.toMapCoords(npc.worldX, npc.worldY, map);
        const pDist = Math.hypot(player.x - pos.x, player.y - pos.y);
        for (let i = 0; i < npc.ambient_chatter.length; i++) {
          const ch = npc.ambient_chatter[i];
          const key = `${npc.id}_${i}`;
          if (this.chatterCooldowns.has(key)) continue;
          if (Array.isArray(ch.periods) && !ch.periods.includes(period)) continue;
          if (pDist <= (ch.trigger_radius || 3)) {
            this.chatterCooldowns.set(key, ch.cooldown_seconds || 120);
            this.activeChatter = {
              npcId: npc.id,
              lines: ch.lines || [],
              lineIdx: 0,
              timer: 2.8
            };
            break;
          }
        }
      }
    }
  }

  render(ctx, map, tw, th, time) {
    if (!this.npcs.length || !map) return;

    // Shop / House door status indicator (Eldoria marker)
    const shopOpen = this.doorStates.shop_general_01 !== "door_closed";
    const shopPos = this.toMapCoords(14, 10, map);
    const sx = shopPos.x * tw;
    const sy = shopPos.y * th;
    ctx.save();
    ctx.fillStyle = shopOpen ? "rgba(52, 211, 153, 0.25)" : "rgba(232, 93, 104, 0.28)";
    ctx.strokeStyle = shopOpen ? "#34d399" : "#e85d68";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(sx - 28, sy - 20, 56, 20, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = shopOpen ? "#bbf7d0" : "#fecdd3";
    ctx.font = "bold 10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(shopOpen ? "เปิด" : "ปิด", sx, sy - 6);
    ctx.restore();

    for (const npc of this.npcs) {
      const pos = this.toMapCoords(npc.worldX, npc.worldY, map);
      const x = pos.x * tw;
      const y = pos.y * th;

      // Lantern or forge glow at night/evening
      if (npc.lanternOn || (npc.role === "blacksmith" && this.lightStates.forge_light === "on")) {
        ctx.save();
        ctx.fillStyle = "rgba(251, 191, 36, 0.20)";
        ctx.beginPath();
        ctx.arc(x, y, 30 + Math.sin(time * 4) * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Ground shadow
      ctx.fillStyle = "rgba(0,0,0,0.42)";
      ctx.beginPath();
      ctx.ellipse(x, y + 14, 13, 6, 0, 0, Math.PI * 2);
      ctx.fill();

      // NPC token with Chrono thick outline
      const col = ROLE_COLORS[npc.role] || ROLE_COLORS.default;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#111";
      ctx.lineWidth = 3.5;
      ctx.stroke();

      // Nameplate
      ctx.fillStyle = "#f8fafc";
      ctx.font = "bold 11px sans-serif";
      ctx.textAlign = "center";
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 3;
      ctx.strokeText(npc.shortName, x, y + 26);
      ctx.fillText(npc.shortName, x, y + 26);

      // Floating bubble icon (♪ / ... / ! / z)
      if (npc.bubbleIcon) {
        const bob = Math.sin(time * 4 + x) * 2.5;
        ctx.fillStyle = "rgba(12, 16, 25, 0.9)";
        ctx.strokeStyle = "#f2d594";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(x - 13, y - 38 + bob, 26, 18, 9);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#fde047";
        ctx.font = "bold 11px sans-serif";
        ctx.fillText(npc.bubbleIcon, x, y - 25 + bob);
      }

      // Active ambient chatter speech bubble
      if (this.activeChatter && this.activeChatter.npcId === npc.id) {
        const text = this.activeChatter.lines[this.activeChatter.lineIdx] || "";
        if (text) {
          ctx.save();
          ctx.font = "bold 12px sans-serif";
          const bw = Math.min(340, Math.max(120, ctx.measureText(text).width + 20));
          const bx = Math.max(12, Math.min(ctx.canvas.width - bw - 12, x - bw / 2));
          const by = Math.max(58, y - 68);
          ctx.fillStyle = "rgba(10, 14, 24, 0.94)";
          ctx.strokeStyle = "#f2d594";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(bx, by, bw, 28, 8);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = "#f8fafc";
          ctx.textAlign = "center";
          ctx.fillText(text, bx + bw / 2, by + 18, bw - 14);
          ctx.restore();
        }
      }
    }
  }
}
