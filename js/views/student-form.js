// Add / edit a student: name (required), photo, halaqa (with suggestions), parent phone, birth date and
// registration date (default today; past allowed so students added late can count from the first week; never in
// the future). When editing, a warning shows when it moves earlier (more absences) or later (present days before it
// stop counting).

import { h, icon, mount, toast, emptyState } from '../ui/dom.js';
import { avatar } from '../ui/avatar.js';
import { resizePhoto } from '../ui/image.js';
import { appState, navigate } from '../app.js';
import { matchRoute } from '../routes.js';
import { listStudents, getStudent, createStudent, updateStudent, getSettings, listAttendance } from '../data/repo.js';
import { presentDaysBefore } from '../core/attendance.js';
import { listHalaqat } from '../core/search.js';
import { todayYmd, formatBoth } from '../core/dates.js';
import { toArabicDigits, countLabel } from '../core/format.js';
import { isScanner, scannerOnlyCard } from '../ui/sync-gate.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
let uid = 0;

export async function render(root, params = {}) {
  const editing = params.id != null;
  // A scanner device records attendance only (app.js redraws this route when the role changes).
  if (isScanner()) {
    root.append(h('section', { class: 'page form-page' }, scannerOnlyCard(editing
      ? { href: `#/student/${encodeURIComponent(params.id)}`, label: 'العودة إلى الطالب' } : {})));
    return;
  }
  const settings = appState.settings || await getSettings();
  const cal = settings.primaryCalendar === 'greg' ? 'greg' : 'hijri';
  const offset = Number(settings.hijriOffset) || 0;
  const [students, student, records] = await Promise.all([
    listStudents(),
    editing ? getStudent(params.id) : Promise.resolve(null),
    editing ? listAttendance() : Promise.resolve([]),
  ]);

  const page = h('section', { class: 'page form-page' });
  root.append(page);

  if (editing && !student) {
    page.append(h('div', { class: 'card' }, emptyState({
      icon: 'user', title: 'الطالب غير موجود', text: 'ربما حُذف هذا الطالب.',
      action: h('a', { href: '#/students', class: 'btn btn-primary' }, 'العودة إلى الطلاب'),
    })));
    return;
  }

  const today = todayYmd();
  const id = (name) => `sf-${name}-${++uid}`;
  const dateText = (ymd) => (YMD.test(ymd) ? toArabicDigits(formatBoth(ymd, offset, cal)) : '');

  // ---------- photo ----------
  let photo = student?.photo instanceof Blob ? student.photo : null;
  let photoTouched = false; // picked, retaken or removed: only then does an edit send the photo
  let busy = false;
  const preview = h('div', { class: 'photo-preview' });
  const removeBtn = h('button', { type: 'button', class: 'btn btn-sm btn-ghost photo-remove', onClick: () => { photo = null; photoTouched = true; paintPhoto(); } },
    icon('trash'), 'إزالة');
  const pickers = [
    { label: 'التقاط صورة', iconName: 'camera', capture: 'user' },
    { label: 'اختيار من المعرض', iconName: 'image', capture: null },
  ].map(({ label, iconName, capture }) => {
    const input = h('input', { type: 'file', accept: 'image/*', capture, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true' });
    input.addEventListener('change', () => onFile(input));
    const btn = h('button', { type: 'button', class: 'btn btn-sm', onClick: () => input.click() }, icon(iconName), label);
    return { input, btn };
  });

  async function onFile(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file || busy) return;
    busy = true;
    preview.classList.add('is-busy');
    try {
      photo = await resizePhoto(file);
      photoTouched = true;
    } catch {
      toast('تعذّر قراءة الصورة. جرّب صورة أخرى.', 'error');
    } finally {
      busy = false;
      preview.classList.remove('is-busy');
      paintPhoto();
    }
  }

  function paintPhoto() {
    const name = nameInput.value.trim();
    const face = photo || name
      ? avatar({ id: student?.id ?? 'new', name, photo }, 112)
      : h('span', { class: 'avatar avatar-empty', style: { width: '112px', height: '112px' } }, icon('user', 52));
    mount(preview, face,
      h('span', { class: 'photo-badge', 'aria-hidden': 'true' }, icon('camera', 18)));
    removeBtn.hidden = !photo;
  }

  // ---------- fields ----------
  const nameId = id('name'), nameErrId = id('name-err');
  const nameInput = h('input', {
    id: nameId, class: 'input', type: 'text', autocomplete: 'off', dir: 'auto', maxlength: '80',
    value: student?.name ?? '', 'aria-required': 'true', placeholder: 'مثال: عبدالله محمد',
  });
  const nameErr = h('p', { id: nameErrId, class: 'field-error', hidden: true }, 'الاسم مطلوب');
  // «مختلفان» in the duplicates dialog lands here (?rename=1): ask for a name that tells the two apart.
  const renameHint = editing && params.rename ? h('p', { class: 'field-warn', 'data-rename-hint': '' }, icon('alert', 16),
    'يوجد طالب آخر بالاسم نفسه: اكتب الاسم الثلاثي ليتميّز عنه') : null;
  const nameField = h('div', { class: 'field' },
    h('label', { class: 'field-label', for: nameId }, 'الاسم', h('span', { class: 'req', 'aria-hidden': 'true' }, ' *')),
    nameInput, nameErr, renameHint);
  let lastInitial = null;
  nameInput.addEventListener('input', () => {
    if (nameInput.value.trim()) setNameError(false);
    const initial = nameInput.value.trim().charAt(0);
    if (!photo && initial !== lastInitial) { lastInitial = initial; paintPhoto(); }
  });
  function setNameError(on) {
    nameField.classList.toggle('has-error', on);
    nameErr.hidden = !on;
    if (on) { nameInput.setAttribute('aria-invalid', 'true'); nameInput.setAttribute('aria-describedby', nameErrId); }
    else { nameInput.removeAttribute('aria-invalid'); nameInput.removeAttribute('aria-describedby'); }
  }

  const listId = id('halaqat');
  const halaqaInput = h('input', {
    id: id('halaqa'), class: 'input', type: 'text', list: listId, autocomplete: 'off', dir: 'auto', maxlength: '60',
    value: student?.halaqa ?? '', placeholder: 'اختياري',
  });
  const datalist = h('datalist', { id: listId }, listHalaqat(students).map((n) => h('option', { value: n })));

  const phoneInput = h('input', {
    id: id('phone'), class: 'input input-ltr', type: 'tel', dir: 'ltr', inputmode: 'tel', autocomplete: 'off',
    maxlength: '20', value: student?.parentPhone ?? '', placeholder: '05xxxxxxxx',
  });

  const birthInput = h('input', {
    id: id('birth'), class: 'input', type: 'date', max: today, value: student?.birthDate ?? '',
  });
  const birthHint = h('p', { class: 'field-hint' });
  const paintBirth = () => { birthHint.textContent = dateText(birthInput.value); birthHint.hidden = !birthHint.textContent; };
  birthInput.addEventListener('input', paintBirth);

  const regInput = h('input', {
    id: id('reg'), class: 'input', type: 'date', max: today, required: true, value: editing ? student.registeredOn : today, 'data-reg': '',
  });
  const regHint = h('p', { class: 'field-hint' });
  let regWarn = null, regLater = null;
  let paintReg = () => { regHint.textContent = dateText(regInput.value); };
  if (editing) {
    regWarn = h('p', { class: 'field-warn', role: 'status', hidden: true }, icon('alert', 16), 'قد يضيف ذلك أيام غياب سابقة');
    const laterText = h('span');
    regLater = h('p', { class: 'field-warn reg-later-warn', role: 'status', hidden: true }, icon('alert', 16), laterText);
    paintReg = () => {
      const v = regInput.value;
      regHint.textContent = dateText(v);
      regWarn.hidden = !(YMD.test(v) && v < student.registeredOn);
      // A later date stops counting the present days before it (they stay stored).
      const n = YMD.test(v) && v > student.registeredOn ? presentDaysBefore(student, records, v) : 0;
      regLater.hidden = n === 0;
      laterText.textContent = n ? `سيُستبعد ${countLabel(n, { one: 'يوم حضور واحد', two: 'يوما حضور', few: 'أيام حضور', many: 'يوم حضور' })} قبل هذا التاريخ` : '';
    };
  }
  regInput.addEventListener('input', () => paintReg());
  paintReg();

  const field = (label, input, ...extra) => h('div', { class: 'field' },
    h('label', { class: 'field-label', for: input.id }, label), input, ...extra);

  const saveBtn = h('button', { type: 'submit', class: 'btn btn-primary' }, icon('check'), editing ? 'حفظ التعديلات' : 'إضافة الطالب');
  const cancelHref = editing ? `#/student/${encodeURIComponent(student.id)}` : '#/students';

  const form = h('form', { class: 'card student-form', novalidate: true, onSubmit: submit },
    h('div', { class: 'photo-section' },
      preview,
      h('div', { class: 'photo-actions' }, pickers.map((p) => p.btn), removeBtn),
      pickers.map((p) => p.input),
      h('p', { class: 'field-hint photo-hint' }, 'الصورة اختيارية، وتُصغَّر تلقائياً.')),
    h('div', { class: 'form-fields' },
      nameField,
      field('الحلقة', halaqaInput, datalist),
      h('div', { class: 'form-row' },
        field('جوال ولي الأمر', phoneInput),
        field('تاريخ الميلاد', birthInput, birthHint)),
      field('تاريخ التسجيل', regInput, regHint, regWarn, regLater,
        h('p', { class: 'field-hint' }, editing
          ? 'يُحسب الغياب ابتداءً من هذا التاريخ، ولا يمكن تسجيل حضور قبله.'
          : 'اليوم افتراضياً. اختر تاريخاً سابقاً إن كان الطالب يحضر من قبل، ليُسجَّل حضوره في الأيام السابقة.'))),
    h('div', { class: 'form-actions' },
      h('a', { href: cancelHref, class: 'btn btn-ghost' }, 'إلغاء'),
      saveBtn));

  page.append(form);
  paintPhoto();
  paintBirth();
  if (!editing || renameHint) setTimeout(() => { if (nameInput.isConnected) nameInput.focus({ preventScroll: true }); }, 60);

  let saving = false;
  async function submit(e) {
    e.preventDefault();
    if (saving || busy) return;
    const name = nameInput.value.trim();
    if (!name) {
      setNameError(true);
      nameInput.focus();
      return;
    }
    if (!YMD.test(regInput.value)) {
      toast('اختر تاريخ التسجيل', 'warn');
      regInput.focus();
      return;
    }
    if (regInput.value > todayYmd()) {
      toast('لا يمكن أن يكون تاريخ التسجيل بعد اليوم', 'warn');
      regInput.focus();
      return;
    }
    const fields = {
      name,
      halaqa: halaqaInput.value.trim().replace(/\s+/g, ' '),
      parentPhone: phoneInput.value.trim(),
      birthDate: YMD.test(birthInput.value) ? birthInput.value : '',
      registeredOn: regInput.value,
    };
    if (!editing || photoTouched) fields.photo = photo;
    saving = true;
    saveBtn.disabled = true;
    try {
      if (editing) {
        await updateStudent(student.id, fields);
        toast('تم حفظ التعديلات', 'success');
        navigate(`#/student/${encodeURIComponent(student.id)}`);
      } else {
        const created = await createStudent(fields);
        // Sticky, so «طباعة بطاقته» can still be used on the student's page; it goes once used or once the user leaves it.
        const done = toast('تمت إضافة الطالب', 'success', {
          sticky: true,
          action: { label: 'طباعة بطاقته', onClick: () => { done.remove(); window.removeEventListener('hashchange', onLeave); navigate(`#/cards?id=${encodeURIComponent(created.id)}`); } },
        });
        const onLeave = () => {
          const m = matchRoute(location.hash);
          if (m?.route?.path === '/student/:id' && m.params.id === created.id) return;
          done.remove();
          window.removeEventListener('hashchange', onLeave);
        };
        window.addEventListener('hashchange', onLeave);
        navigate(`#/student/${encodeURIComponent(created.id)}`);
      }
    } catch (err) {
      toast(err?.message || 'تعذّر الحفظ', 'error');
      saving = false;
      saveBtn.disabled = false;
    }
  }

}
