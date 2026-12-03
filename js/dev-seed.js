// Dev-only demo data (loaded by app.js for `?seed=1` on localhost). Deterministic: same students, ids and
// attendance pattern on every run (relative to today), so screenshots can target `#/student/FAJR22`.

import { listStudents, createStudent, markPresent } from './data/repo.js';
import { newStudentId } from './core/ids.js';
import { todayYmd, addDays } from './core/dates.js';

export const SEED_FIRST_ID = 'FAJR22';

const NAMES = [
  'عبدالله محمد العتيبي', 'أحمد خالد الزهراني', 'يوسف إبراهيم القحطاني', 'عمر سعيد الغامدي', 'محمد عبدالرحمن الشهري',
  'إبراهيم ناصر الدوسري', 'خالد فهد المطيري', 'سلمان علي الحربي', 'عبدالرحمن سالم العمري', 'فيصل ماجد السبيعي',
  'حمزة يحيى الأحمدي', 'زياد طارق البلوي', 'معاذ حسن الشمري', 'أنس عادل الجهني', 'بلال منصور العنزي',
  'سعد عبدالعزيز الرشيدي', 'تميم وليد الثقفي', 'مصعب هشام السلمي', 'إياد سامي الخالدي', 'نواف بدر العصيمي',
  'ريان مشعل القرني', 'عاصم جمال الفيفي', 'لؤي رائد الحازمي', 'هاشم صالح الأنصاري', 'عبدالملك أيمن المالكي',
];
const HALAQAT = ['حلقة أبي بكر الصديق', 'حلقة عمر بن الخطاب', 'حلقة عثمان بن عفان'];

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Insert demo data when there are no students yet. Returns the number of students created. */
export async function seedDemoData(now = new Date()) {
  if ((await listStudents({ includeDeleted: true })).length) return 0;
  const rand = mulberry32(1446);
  const today = todayYmd(now);
  const ids = new Set();
  const students = [];
  for (let i = 0; i < NAMES.length; i++) {
    const id = i === 0 ? SEED_FIRST_ID : newStudentId(ids, rand);
    ids.add(id);
    const halaqa = i === 0 || rand() < 0.5 ? HALAQAT[Math.floor(rand() * HALAQAT.length)] : '';
    const parentPhone = i === 0 || rand() < 0.45 ? `05${Math.floor(10000000 + rand() * 89999999)}` : '';
    const birthDate = i === 0 || rand() < 0.4
      ? `${2010 + Math.floor(rand() * 8)}-${String(1 + Math.floor(rand() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rand() * 28)).padStart(2, '0')}`
      : '';
    // The first student registered 60 days ago (full history); the rest spread over the last 60 days.
    const registeredOn = addDays(today, -(i === 0 ? 60 : Math.floor(rand() * 60)));
    students.push(await createStudent({ id, name: NAMES[i], halaqa, parentPhone, birthDate, registeredOn }));
  }
  for (let back = 29; back >= 0; back--) {
    const day = addDays(today, -back);
    if (back > 0 && rand() < 1 / 6) continue; // non-session day
    const [y, m, d] = day.split('-').map(Number);
    for (const s of students) {
      if (s.registeredOn > day || rand() >= 0.7) continue;
      // Never in the future (seeding before ~05:40): a future createdAt would survive a later reset (resetAt rule).
      const at = new Date(Math.min(new Date(y, m - 1, d, 5, Math.floor(rand() * 40)).getTime(), now.getTime()));
      await markPresent(s.id, day, rand() < 0.85 ? 'scan' : 'manual', at);
    }
  }
  return students.length;
}

/**
 * Dev-only performance data set (loaded by app.js for `?seed=perf` on localhost; used by tests/perf/perf.mjs):
 * REPLACES the database with `students` synthetic students (5 halaqat plus some without one) and `days` days of
 * history ending today, ~70% attendance on ~6 of 7 days. Written in one transaction through importBackup.
 * Returns {students, records}.
 * @param {{students?: number, days?: number, now?: Date}} [opts]
 * @returns {Promise<{students: number, records: number}>}
 */
export async function seedPerfData({ students: n = 1000, days = 365, now = new Date() } = {}) {
  const { importBackup } = await import('./data/repo.js');
  const rand = mulberry32(2026);
  const today = todayYmd(now);
  const t0 = now.getTime();
  const ids = new Set();
  const halaqat = ['حلقة أبي بكر', 'حلقة عمر', 'حلقة عثمان', 'حلقة علي', 'حلقة الحسن'];
  const students = [];
  for (let i = 0; i < n; i++) {
    const id = newStudentId(ids, rand);
    ids.add(id);
    const name = `${NAMES[i % NAMES.length]} ${i + 1}`;
    const registeredOn = addDays(today, -(rand() < 0.8 ? days - 1 : Math.floor(rand() * days)));
    students.push({
      id, name, photo: null, parentPhone: rand() < 0.5 ? `05${Math.floor(10000000 + rand() * 89999999)}` : '',
      birthDate: '', halaqa: rand() < 0.85 ? halaqat[i % halaqat.length] : '', registeredOn,
      createdAt: t0, updatedAt: t0, deleted: false, deviceId: 'perf',
    });
  }
  const attendance = [];
  for (let back = days - 1; back >= 0; back--) {
    const day = addDays(today, -back);
    if (back > 0 && rand() < 1 / 7) continue; // non-session day
    for (const s of students) {
      if (s.registeredOn > day || rand() >= 0.7) continue;
      const mm = String(Math.floor(rand() * 40)).padStart(2, '0');
      attendance.push({
        id: `${s.id}_${day}`, studentId: s.id, date: day, time: `05:${mm}`, method: rand() < 0.9 ? 'scan' : 'manual',
        deviceId: 'perf', createdAt: t0, updatedAt: t0, deleted: false,
      });
    }
  }
  await importBackup({ app: 'fajr-attendance', version: 1, exportedAt: t0, settings: {}, students, attendance }, 'replace');
  return { students: students.length, records: attendance.length };
}
