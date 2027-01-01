import { audio } from "./audio.js";

/**
 * UI Controller — Minimalist Dialog Box, HUD, Battle Panels & Modals
 */
export class UIController {
  constructor() {
    this.el = {
      titleScreen: document.getElementById("title-screen"),
      hudBar: document.getElementById("hud-bar"),
      hudZone: document.getElementById("hud-zone"),
      hudAct: document.getElementById("hud-act"),
      hudTime: document.getElementById("hud-time"),
      hudDrawerToggle: document.getElementById("btn-hud-drawer-toggle"),
      hudDrawer: document.getElementById("hud-drawer"),
      hintBar: document.getElementById("hint-bar"),
      dialogOverlay: document.getElementById("dialog-overlay"),
      dialogPortraitWrap: document.getElementById("dialog-portrait-wrap"),
      dialogPortrait: document.getElementById("dialog-portrait"),
      dialogSpeaker: document.getElementById("dialog-speaker"),
      dialogText: document.getElementById("dialog-text"),
      dialogMeta: document.getElementById("dialog-meta"),
      battleUI: document.getElementById("battle-ui"),
      turnStrip: document.getElementById("turn-order-strip"),
      battleBanner: document.getElementById("battle-banner"),
      partyPanel: document.getElementById("party-status-panel"),
      activeActorName: document.getElementById("active-actor-name"),
      activeActorPos: document.getElementById("active-actor-pos"),
      subPanel: document.getElementById("sub-command-panel"),
      modalOverlay: document.getElementById("modal-overlay"),
      modalTitle: document.getElementById("modal-title"),
      modalBody: document.getElementById("modal-body"),
      toasts: document.getElementById("toast-container")
    };
    this.initHudDrawer();
  }

  initHudDrawer() {
    const toggle = this.el.hudDrawerToggle;
    const drawer = this.el.hudDrawer;
    if (!toggle || !drawer) return;

    const closeDrawer = () => {
      drawer.classList.add("hidden");
      toggle.setAttribute("aria-expanded", "false");
    };

    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = drawer.classList.contains("hidden");
      drawer.classList.toggle("hidden", !willOpen);
      toggle.setAttribute("aria-expanded", String(willOpen));
      audio.playSfx(willOpen ? "menu_confirm" : "menu_cancel");
    });

    drawer.addEventListener("click", (e) => {
      if (e.target.closest("button")) closeDrawer();
    });

    document.addEventListener("click", (e) => {
      if (!drawer.classList.contains("hidden") && !drawer.contains(e.target) && e.target !== toggle) {
        closeDrawer();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeDrawer();
    });

    this.closeHudDrawer = closeDrawer;
  }

  setMode(mode) {
    this.el.titleScreen.classList.toggle("hidden", mode !== "TITLE");
    this.el.hudBar.classList.toggle("hidden", mode !== "EXPLORE");
    this.el.hintBar.classList.toggle("hidden", mode !== "EXPLORE");
    this.el.dialogOverlay.classList.toggle("hidden", mode !== "CUTSCENE");
    this.el.battleUI.classList.toggle("hidden", mode !== "BATTLE");
    if (mode !== "EXPLORE" && this.closeHudDrawer) this.closeHudDrawer();
    if (mode !== "BATTLE") this.hideSubPanel();
  }

  updateHud(zoneName, actName, gold, timeOfDay = "day", clockText = "") {
    this.el.hudZone.textContent = zoneName;
    this.el.hudAct.textContent = `${actName} • ${gold}G`;
    if (this.el.hudTime) {
      const clock = clockText ? ` ${clockText}` : "";
      this.el.hudTime.textContent = (timeOfDay === "night" ? "☾ กลางคืน" : "☀ กลางวัน") + clock;
    }
  }

  showDialog(speaker, text, meta, portraitUrl = "") {
    this.el.dialogSpeaker.textContent = speaker;
    this.el.dialogText.textContent = text;
    this.el.dialogMeta.textContent = meta || "";
    if (this.el.dialogPortraitWrap && this.el.dialogPortrait) {
      if (portraitUrl) {
        this.el.dialogPortrait.src = portraitUrl;
        this.el.dialogPortrait.alt = speaker || "";
        this.el.dialogPortraitWrap.classList.remove("hidden");
        this.el.dialogPortrait.onerror = () => this.el.dialogPortraitWrap.classList.add("hidden");
      } else {
        this.el.dialogPortraitWrap.classList.add("hidden");
      }
    }
  }

  setBanner(text) {
    this.el.battleBanner.textContent = text;
  }

  renderBattle(battle) {
    // Turn order chips
    const order = battle.getTurnOrderPreview();
    this.el.turnStrip.innerHTML = order
      .map((u, idx) => {
        const cls = ["turn-chip"];
        if (u.side === "enemy") cls.push("enemy");
        if (idx === 0 || u === battle.activeActor) cls.push("active");
        const short = u.name === "Princess Elena" ? "Elena" : u.name.split(" ")[0];
        return `<span class="${cls.join(" ")}">${short}</span>`;
      })
      .join("");

    // Party status rows
    this.el.partyPanel.innerHTML = battle.party
      .map((p) => {
        const hpPct = Math.max(0, Math.min(100, (p.hp / p.maxHp) * 100));
        const mpPct = Math.max(0, Math.min(100, (p.mp / p.maxMp) * 100));
        const atbPct = Math.max(0, Math.min(100, p.atb));
        const isDragon = p.position === "back_dragon";
        const cls = ["party-row"];
        if (p === battle.activeActor) cls.push("active");
        if (p.hp <= 0) cls.push("dead");
        const rageStyle = p.isEnragedState && p.hp > 0 ? 'style="border-color:#ef4444;box-shadow:0 0 10px rgba(239,68,68,0.45)"' : "";
        return `
          <div class="${cls.join(" ")}" ${rageStyle}>
            <div class="name-wrap">
              <span>${p.name === "Princess Elena" ? "Elena" : p.name.split(" ")[0]}</span>
              <span class="badge ${isDragon ? "dragon" : ""}">${isDragon ? "มังกรหลัง" : "แนวหน้า"}</span>
              ${(p.canUseLimitBreak || (p.rage ?? p.lb ?? 0) >= 100) && battle.limitBreaks?.[p.id] ? `<span class="badge" style="color:#fde047;border-color:#fde047">★LB</span>` : ""}
            </div>
            <div class="bar-wrap">
              <div class="bar-label"><span>HP</span><span>${p.hp}/${p.maxHp}</span></div>
              <div class="bar"><div class="bar-fill hp" style="width:${hpPct}%"></div></div>
            </div>
            <div class="bar-wrap">
              <div class="bar-label"><span>MP</span><span>${p.mp}/${p.maxMp}</span></div>
              <div class="bar"><div class="bar-fill mp" style="width:${mpPct}%"></div></div>
            </div>
            <div class="bar-wrap">
              <div class="bar-label"><span>ATB</span><span>${Math.floor(atbPct)}%</span></div>
              <div class="bar"><div class="bar-fill atb" style="width:${atbPct}%"></div></div>
            </div>
          </div>
        `;
      })
      .join("");

    // Active actor header
    if (battle.activeActor) {
      this.el.activeActorName.textContent = battle.activeActor.name;
      const isDragon = battle.activeActor.position === "back_dragon";
      this.el.activeActorPos.textContent = isDragon ? "Backline มังกร" : "Frontline";
      this.el.activeActorPos.className = isDragon ? "badge dragon" : "badge";
    } else {
      this.el.activeActorName.textContent = "กำลังชาร์จ ATB...";
      this.el.activeActorPos.textContent = "-";
      this.el.activeActorPos.className = "badge";
    }
  }

  showSubPanel(items, onSelect) {
    this.el.subPanel.innerHTML = "";
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "muted";
      empty.textContent = "ไม่มีรายการที่ใช้ได้";
      this.el.subPanel.appendChild(empty);
    } else {
      for (const it of items) {
        const btn = document.createElement("button");
        btn.className = "sub-btn";
        if (it.disabled) btn.disabled = true;
        if (it.title) btn.title = it.title;
        btn.innerHTML = `<span><strong>${it.label}</strong></span><span class="muted">${it.meta}</span>`;
        btn.onclick = () => {
          if (btn.disabled) return;
          audio.playSfx("menu_confirm");
          this.hideSubPanel();
          onSelect(it.value);
        };
        this.el.subPanel.appendChild(btn);
      }
    }
    this.el.subPanel.classList.remove("hidden");
  }

  hideSubPanel() {
    this.el.subPanel.classList.add("hidden");
  }

  openModal(title, htmlOrNodes) {
    audio.playSfx("menu_confirm");
    this.el.modalTitle.textContent = title;
    this.el.modalBody.innerHTML = "";
    if (typeof htmlOrNodes === "string") {
      this.el.modalBody.innerHTML = htmlOrNodes;
    } else {
      this.el.modalBody.appendChild(htmlOrNodes);
    }
    this.el.modalOverlay.classList.remove("hidden");
  }

  closeModal() {
    if (!this.el.modalOverlay.classList.contains("hidden")) {
      audio.playSfx("menu_cancel");
    }
    this.el.modalOverlay.classList.add("hidden");
  }

  toast(msg) {
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = msg;
    this.el.toasts.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }
}
