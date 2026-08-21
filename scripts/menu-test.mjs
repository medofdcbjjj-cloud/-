import { database } from '../server/db/connection.js';
import { listCategories } from '../server/modules/categories/categories.repository.js';
import { addProduct } from '../server/modules/products/products.service.js';
import { buildHelpMessage, processBotMessage } from '../server/modules/whatsapp/whatsapp.bot.js';
import { getWhatsappMenu, getWhatsappMenuSections, saveWhatsappMenu } from '../server/modules/whatsapp/whatsapp-menu.repository.js';
import { createAuthorizedNumber, deleteAuthorizedNumber } from '../server/modules/whatsapp/authorized-numbers.repository.js';

const original = getWhatsappMenu();
const testProduct = addProduct({
  code: `MENU-TEST-${Date.now()}`,
  name: 'AUTOMATED MENU TEST PRODUCT',
  category: listCategories()[0].id,
  sellPrice: 35,
  qty: 5,
  minQty: 1,
});
let sequence = 0;
let authorizedNumber = null;
const testPhone = `+2010888${String(Date.now()).slice(-6)}`;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  process.stdout.write(`PASS ${message}\n`);
}

async function send(body, senderPhone = testPhone) {
  const replies = [];
  await processBotMessage({
    id: `menu-test-${++sequence}`,
    from: '88800022@lid',
    senderPhone,
    body,
    reply: async (text) => replies.push(text),
  });
  return replies[0];
}

try {
  authorizedNumber = createAuthorizedNumber({ phone: testPhone, label: 'Menu automated test', enabled: true });
  const changed = {
    ...original,
    title: 'قائمة اختبار Apple Care',
    welcome: 'اختر خدمة الاختبار',
    items: [
      original.items.find((item) => item.id === 'products'),
      ...original.items.filter((item) => item.id !== 'products').map((item) => (
        item.id === 'search' ? { ...item, label: 'ابحث الآن', emoji: '🔎' }
          : item.id === 'price' ? { ...item, enabled: false }
            : item
      )),
      {
        id: 'custom-test-menu',
        core: false,
        audience: 'public',
        command: 'اختبار القائمة',
        label: 'اختبار مخصص',
        emoji: '🧪',
        description: 'عنصر مخصص للاختبار',
        prompt: 'اكتب اختبار القائمة',
        response: 'الرد المخصص يعمل',
        enabled: true,
      },
    ],
  };
  const saved = saveWhatsappMenu(changed);
  assert(saved.title === changed.title, 'menu title saved');
  assert(getWhatsappMenu().title === changed.title, 'menu settings persisted in SQLite');
  const help = buildHelpMessage(false);
  assert(help.includes('قائمة اختبار Apple Care'), 'help reads saved menu title');
  assert(help.includes('🔎 ابحث الآن'), 'help reads edited label and emoji');
  assert(!help.includes('معرفة سعر منتج'), 'hidden menu item is omitted');
  assert(help.indexOf('منتجات') < help.indexOf('ابحث الآن'), 'menu item order is preserved');
  assert((await send('اختبار القائمة')) === 'الرد المخصص يعمل', 'custom menu item uses configured response');
  assert((await send(`سعر ${testProduct.code}`))?.includes('السعر:'), 'hidden core item keeps its text command');

  const moved = saveWhatsappMenu({
    ...saved,
    items: saved.items.map((item) => item.id === 'low-stock' ? { ...item, section: 'public' } : item),
  });
  assert(moved.items.find((item) => item.id === 'low-stock').section === 'public', 'core menu item section change is saved');
  assert(getWhatsappMenuSections(moved, true).publicItems.some((item) => item.id === 'low-stock'), 'moved core item appears in the selected section');
  const movedCustom = saveWhatsappMenu({
    ...moved,
    items: moved.items.map((item) => item.id === 'custom-test-menu' ? { ...item, section: 'staff' } : item),
  });
  assert(getWhatsappMenuSections(movedCustom, false).staffItems.length === 0, 'staff-section custom item stays hidden from unauthorized numbers');
  assert(getWhatsappMenuSections(movedCustom, true).staffItems.some((item) => item.id === 'custom-test-menu'), 'custom item appears in its selected staff section');

  const withoutCustom = { ...movedCustom, items: movedCustom.items.filter((item) => item.id !== 'custom-test-menu') };
  saveWhatsappMenu(withoutCustom);
  assert(!getWhatsappMenu().items.some((item) => item.id === 'custom-test-menu'), 'custom menu item can be deleted');
  assert(getWhatsappMenu().items.some((item) => item.id === 'price'), 'core menu item cannot delete its business logic');
} finally {
  saveWhatsappMenu(original);
  database.prepare('DELETE FROM products WHERE id = ?').run(testProduct.id);
  if (authorizedNumber) deleteAuthorizedNumber(authorizedNumber.id);
  database.close();
}
