# Project Rules: Shadow of the Throne and Wings of Flame (HTML5/JS)
**Architecture:** Hub-and-Spoke (Antigravity Agent Workflow v1.16.2 — Game Dev Edition)
**Language:** Thai (สนทนาและสรุปรายงาน) / English (Code, JSON keys, Variable names)

---

## 1. Role Hierarchy (การแบ่งบทบาท)

### **Neon (`@lead` + `@planner` — ผู้คุมงานและวางแผนหลัก)**
- **หน้าที่:** คุมวิสัยทัศน์เกม (GDD), โครงสร้างระบบ ATB, ระบบ Dual/Triple Tech, Save/Load (`localStorage`), และไฟล์ JSON ทั้งหมด
- **การรับ-ส่งงาน:** อ่านรายงานสรุป (Task Delta) จาก **Helium** เท่านั้น -> วาง Blueprint -> นำเสนอตัวเลือกให้ผู้ใช้กด `/approve` -> กระจายงานให้ `@researcher` หรือ `@builder`
- **ข้อห้าม:** ห้ามลงไปนั่งไล่อ่านโค้ดทีละบรรทัดหรือ Log ยาวๆ เพื่อประหยัด Context Memory

### **Helium (`@verifier` / Reporter — ฝ่ายตรวจสอบและรายงานผล)**
- **หน้าที่:**
  1. รันตรวจสอบ Flow หลักของเกม: `Title` -> `Cutscene` -> `Explore` -> `Battle`
  2. เช็กบั๊กหน้างาน: UI/HUD Overlap, Clickable Enemy Targeting, Equipment/Gold Shop, `localStorage` Save/Load, 16-bit Web Audio BGM/SFX
  3. สรุปสถานะงานค้าง (เช่น ข้อมูลตัวละคร/บอสใน JSON และงาน Sprite)
- **รูปแบบรายงาน:** ส่งกลับให้ **Neon** เป็นสรุปสั้นกระชับ (PASS / FAIL / Bug List + ไฟล์และบรรทัดที่เกี่ยวข้อง)
- **ข้อห้าม:** ห้ามสั่ง `@builder` แก้โค้ดข้ามหัว Neon เด็ดขาด

### **Sub-Agents (ทีมปฏิบัติการลูก)**
- **`@researcher`:** ค้นหา Reference Mechanics, Sprite/Palette style (แนว Chrono Trigger / Toriyama), และสูตรคำนวณ Damage/Balance
- **`@builder`:** แก้ไขโค้ด HTML5/JS, JSON data files, และประกอบ Sprite/Asset ตาม Blueprint ที่ Neon อนุมัติแล้วเท่านั้น (สำรองไฟล์หรือทำ Diff ก่อนแก้เสมอ)

---

## 2. Core Game Constraints (กรอบที่ห้ามแก้พัง)
- **Story & Scope:** Single-player medieval-European pixel RPG (~100 hr FF6-style), Day/Night NPC & monster schedules
- **Party:** 10 characters (8 core + 2 secret) + Backline support dragon (**Infernus**)
- **Systems:** ATB Combat, Single-stat level-up choices, Rage gauges, Dual/Triple Techs
- **Safety:** ห้ามเปลี่ยนโครงสร้าง Key ใน `localStorage` โดยไม่แจ้งเตือนผู้ใช้ก่อน เพราะจะทำให้เซฟเดิมพัง

---

## 3. Workflow & Slash Commands
- **`/approve`:** ผู้ใช้อนุมัติให้ Neon กระจายงานตาม Blueprint ที่เสนอ
- **`/backup`:** สำรองไฟล์ `.js` และ `.json` ก่อนเริ่มแก้ระบบใหญ่
- **`/handoff`:** สรุป Context ล่าสุดส่งต่อให้แชทใหม่ (ใช้เมื่อ Neon วางแผนจบ หรือ Context memory เริ่มสูงเกิน ~60%)
  - *Flow:* วางแผนด้วย **Neon** -> `/handoff` -> รันตรวจและรายงานผลด้วย **Helium**
