# Shadow of the Throne & Wings of Flame (เงาบัลลังก์กับปีกเพลิง)

Classic 2D Pixel-Art JRPG (HTML5 Canvas 16:9 / Responsive) สไตล์ **Chrono Trigger / อากิระ โทริยามะ** — รองรับทั้งการรันในเครื่อง (Local) และ **GitHub Pages** แบบไม่ต้อง build และไม่ต้องใช้ไฟล์เสียง `.mp3` ภายนอก

## ฟีเจอร์หลัก
- **115 รายการครบชุด**: ตัวละครฝั่งผู้เล่น **10 ตัว** (Primary 8 + Secret 2), มอนสเตอร์ทั่วไป **76 ตัว**, และบอส **29 ตัว** (Mid/Quest/Bounty 14 + Story 10 + Superboss 5)
- **ระบบต่อสู้ ATB + Rage / Limit Break**: เกจความโกรธ (HP ≤ 25% โกรธเร็วขึ้น 1.5×), Limit Break ครบ 10 ตัว, Dual Tech 4 ท่า, Triple Tech 2 ท่า, และ Enrage Ultimate ชาร์จเตือนล่วงหน้า 1 เทิร์น
- **ไทม์ไลน์ Infernus (Backline Dragon Guardian)**: ออกแบบให้เข้าร่วมทีมช่วงท้ายเกม (**Act 4 ก่อนบุกปราสาทมาลคอร์**) พร้อมเรลิก `rel_ancient_fang` และสกิล `เกราะปีกเพลิง`, `ไออุ่นเพลิงฟื้นฟู`, `คำรามบรรพกาล`, `โอบปีกถอนกำลัง`
- **Equipment Screen & Shop System**: สวมใส่อาวุธ/เกราะ/เครื่องประดับจาก `data/items.json` คำนวณสเตตัสจริง (`ATK`, `DEF`, `MAG`, `SPD`, `element_resist`, `rage_gain_up_30pct`, `atb_start_50pct`) และซื้อ-ขายด้วย Gold
- **Save / Load (`localStorage`)**: บันทึกความคืบหน้าและกด **`เล่นต่อ (Continue)`** บนหน้า Title ได้ทันที
- **16-bit Web Audio API (`engine/audio.js`)**: สังเคราะห์เสียง SFX 12 แบบ และ BGM Loop (`title`, `explore_day`, `explore_night`, `battle`, `boss`) พร้อมปุ่ม Mute จำค่าไว้ใน `localStorage`
- **Event-Driven Cutscenes**: ครบ 8 ฉาก (`act1_escape` → `cutscene_act1_woods_arrival`, `act2_split` → `cutscene_act2_seth_joins`, `act3_seals` → `cutscene_act3_infernus_joins`, `act4_ruin` → `cutscene_ending_credits`)

## วิธีเล่น & ปุ่มลัด
| ปุ่ม / การกระทำ | คำอธิบาย |
| --- | --- |
| `WASD` / `↑↓←→` | เดินสำรวจแผนที่ |
| `Space` / `E` | คุย / สำรวจจุดคัตซีน / ท้าสู้บอสประจำโซน |
| `T` | สลับ **กลางวัน / กลางคืน** (เปลี่ยนมอนสเตอร์และ BGM) |
| `B` | ทดสอบเข้าฉากต่อสู้ทันที |
| `I` | เปิดคลังไอเทม (`consumables`, `weapons`, `armors`, `accessories`, `relics`) |
| `U` | เปิดหน้า **สวมใส่อุปกรณ์ (Equipment)** พร้อมส่วนต่างสเตตัส `+/-` |
| `S` | เปิดหน้า **ร้านค้า (Shop)** ซื้อ-ขายด้วย Gold |
| `P` | จัดทัพปาร์ตี้ (หน้า 3 / หลัง 1 — `Infernus` ปลดล็อกใน Act 4) |
| `Q` | เปิดบันทึกเควส (4 องก์ / ส่วนตัว / ล่าค่าหัว / Post-Game) |
| `M` | เปลี่ยนโซนแผนที่ (6 โซนหลัก) |
| `Esc` | ปิดหน้าต่างเมนู |
| ปุ่ม `🔊` / `🔇` (มุมขวาบน) | เปิด / ปิดเสียง 16-bit |
| คลิกที่ศัตรู (ฉากต่อสู้) | เลือกเป้าหมาย `▼ TARGET` |

## วิธีรันในเครื่อง (Local)
```bash
python3 -m http.server 8080 --directory .
```
จากนั้นเปิด `http://localhost:8080` ในเบราว์เซอร์ (ต้องเปิดผ่าน HTTP server เพื่อโหลด JSON และ ES Modules)

## โครงสร้างโปรเจกต์
```text
shadow-of-the-throne/
├── index.html          # หน้าหลัก Canvas 16:9 / Responsive
├── style.css           # Minimalist Dark-Gold RPG UI
├── .nojekyll           # สำหรับ GitHub Pages
├── docs/               # GDD.md, ASSET_LIST.md (เช็กลิสต์ 115 รายการ)
├── assets/             # สไปรต์ PNG โปร่งใส (party/enemies/bosses), maps, audio
├── data/               # party, enemies, skills, items, quests, limit_breaks, enrage_ultimates
├── maps/               # แผนที่ 6 โซน (Encounter Table แยกกลางวัน/กลางคืน)
├── cutscenes/          # ลำดับอีเวนต์และบทสนทนา 8 ฉาก
└── engine/             # main.js, battle.js, equipment.js, audio.js, map_loader.js, ui.js
```

## การขึ้น GitHub Pages
```bash
git init
git add .
git commit -m "Initial release: Shadow of the Throne & Wings of Flame"
git branch -M main
git remote add origin https://github.com/PLAMplam/shadow-of-the-throne.git
git push -u origin main
```
จากนั้นไปที่ **Settings → Pages → Branch: `main` / `/ (root)` → Save**
