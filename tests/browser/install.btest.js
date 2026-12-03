import { test, assert, assertEqual } from './harness.js';
import { render } from '../../js/views/install.js';
import { takeCleanups } from '../../js/ui/shell.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

test('install view: title, Android and iPhone steps, no install button without a prompt', async () => {
  const root = document.createElement('div');
  await render(root);
  try {
    assert(document.title.startsWith('تثبيت التطبيق'), document.title);
    assert(root.textContent.includes('أندرويد'), 'android section');
    assert(root.textContent.includes('آيفون'), 'iphone section');
    assert(root.textContent.includes('إضافة إلى الشاشة الرئيسية'), 'add to home screen step');
    assertEqual(root.querySelectorAll('.install-art').length, 2);
    assert(!root.textContent.includes('تثبيت الآن'), 'no prompt button yet');
    assert(!root.textContent.includes('التطبيق مثبت'), 'not standalone in the test runner');
  } finally {
    for (const fn of takeCleanups()) fn();
  }
});

test('install view: beforeinstallprompt shows "تثبيت الآن" which calls prompt() once', async () => {
  const root = document.createElement('div');
  await render(root);
  try {
    let prompted = 0;
    const e = new Event('beforeinstallprompt');
    e.prompt = async () => { prompted++; };
    e.userChoice = Promise.resolve({ outcome: 'dismissed' });
    window.dispatchEvent(e);
    await tick();
    const btn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('تثبيت الآن'));
    assert(btn, 'install button appears');
    btn.click();
    await tick(); await tick();
    assertEqual(prompted, 1);
    assert(![...root.querySelectorAll('button')].some((b) => b.textContent.includes('تثبيت الآن')), 'button gone after use');
  } finally {
    for (const fn of takeCleanups()) fn();
  }
});
