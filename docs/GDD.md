# Shadow of the Throne & Wings of Flame (เงาบัลลังก์กับปีกเพลิง) — GDD

- **Genre**: Classic 2D Pixel-Art JRPG (100-Hour Scale)
- **Art Direction**: Chrono Trigger / Akira Toriyama Style (Thick clean outlines, distinct silhouettes, expressive proportions)
- **Platform**: HTML5 Canvas / JavaScript (Local & GitHub Pages compatible)

## 1. Core Concept & Story Structure (4 Acts + Post-Game)
เรื่องราวความขัดแย้งระหว่างราชวงศ์ มนุษย์ และเผ่าพันธุ์มังกร:
- **Act 1 (Lv. 1–12)**: การหลบหนีจากปราสาท ท่อระบายน้ำ และป่าหมอกพิษ (`act1_escape.json`)
- **Act 2 (Lv. 12–22)**: เมืองชายแดน เหมืองร้าง (เส้นทางลุงบาร์ก) และถ้ำผลึกน้ำแข็ง (ดวลกับเซธ) (`act2_split.json`)
- **Act 3 (Lv. 22–34)**: ซากปราสาทลอยฟ้า และภารกิจตามหา 3 ตราประทับธาตุ (ป่า, น้ำแข็ง, สายฟ้า) (`act3_seals.json`)
- **Act 4 (Lv. 35–75)**: โลกยุค Dark Gothic (World of Ruin) รวบรวมพรรคพวก ทำเควสส่วนตัว ล่าค่าหัว 4 เป้าหมาย และบุกปราสาทมาลคอร์ (`act4_ruin.json`)
- **Post-Game (Lv. 75–99)**: หอคอยบททดสอบ 100 ชั้น (Spire of Trials) และบอสลับระดับตำนาน 5 ตัว

## 2. Party Roster (10 Playable Characters)
จัดทีมลงสู้ครั้งละ **4 คน** (**หน้า 3 / หลัง 1**) พร้อมระบบ **Dual / Triple Tech**:
- **Primary (8)**: Hero (Knight), Seth, Princess Elena, Bark, Luna, Raven, Vera, Infernus
- **Secret (2)**: Vaelis (อดีตผู้คุมวิญญาณ), Aura-0 (หุ่นเกราะไอน้ำต้องสาป)

### Special Role: Infernus (Backline Dragon Guardian)
เนื่องจากขนาดตัวที่ใหญ่กว่ามนุษย์ **อินเฟอร์นัส** จะประจำตำแหน่ง **Backline Guardian** เสมอ โดยกางปีกโอบอุ้มทีมจากแนวหลัง ทำหน้าที่:
1. **กางเกราะปีกเพลิง** — ลดดาเมจให้ทั้งทีม 35% และรับดาเมจแทนแนวหน้าบางส่วน
2. **ไออุ่นเพลิง** — ฟื้นฟู HP และล้างสถานะผิดปกติให้ทั้งปาร์ตี้
3. **คำรามเพลิงมังกร** — บัฟ ATK และเร่งเกจ ATB ให้ทั้งปาร์ตี้

## 3. World & Enemy Distribution (115 Unique Entities)
- **Party Characters**: **10** (Primary 8 + Secret 2)
- **Common Monsters & Guards**: **76** (20 พื้นฐาน + 8 ทหารวัง + 48 ประจำ 6 โซน)
- **Mid-Bosses & Quest/Bounty Bosses**: **14** (6 บอสย่อย + 4 บอสเควสส่วนตัว + 4 บอสล่าค่าหัว)
- **Story Bosses**: **10** ตัว/ร่าง (รวม Fallen Seth และ Malcor 3 เฟส)
- **Secret Superbosses**: **5** ตัว (Tiamat, First Paladin, Omega-Prime, Nosferatu, Aurelius ชั้น 100)
- **รวมทั้งหมด**: 10 + 76 + 14 + 10 + 5 = **115 รายการ**

## 4. Technical Guidelines
- แยก Data ออกจาก Logic ทั้งหมด (โหลดข้อมูลผ่าน JSON ใน `/data/`)
- ระบบ Encounter ผูกกับ `zone_id` และช่วงเวลา `day/night` (มอนสเตอร์บางตัวออกเฉพาะกลางคืน)
- ใช้ `enemy_tier` กำหนดพฤติกรรม AI:
  - `common`: โจมตีปกติเป็นหลัก
  - `elite`: โจมตีแรง + ท่าป่วน/ชาร์จพลังเมื่อ HP ต่ำ
  - `midboss`: สลับท่าเดี่ยว/หมู่ และมีช่วงตั้งรับเสริมพลัง
  - `storyboss`: AI หลายจังหวะ โจมตีหมู่/ดีบัฟ และเข้าสู่ Rage เมื่อ HP < 40%
  - `superboss`: AI ระดับตำนาน โจมตีรุนแรง ฟื้นตัว/เร่ง ATB และปลดปล่อยอัลติเมท
