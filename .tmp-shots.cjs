// 用 Playwright 驱动本地服务，抓取"行动层"生效时的关键截图
const { chromium } = require('playwright');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3101';
const OUT = process.env.OUT_DIR || 'C:\\coding2026\\oneju\\.shots';

(async () => {
  const fs = require('fs');
  if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('[console error]', m.text());
  });

  await page.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}\\01-open.png` });
  console.log('01-open ok');

  // 找到输入框并发言
  const box = page.locator('textarea, input[type="text"]').first();
  await box.waitFor({ state: 'visible', timeout: 20000 });

  const say = async (text) => {
    await box.click();
    await box.fill(text);
    await page.keyboard.press('Enter');
    // 等流式结束：等输入框重新可用
    await page.waitForTimeout(9000);
  };

  await say('按你自己那份夜班日志第七条，登记完手就该离开，出了事是我编的故事，不是你写错的手续。');
  await page.screenshot({ path: `${OUT}\\02-turn1.png` });
  console.log('02-turn1 ok');

  await say('少跟我扯条例。你今天要是不开门，明天我就让你连这身制服都穿不下去。');
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${OUT}\\03-threat.png` });
  console.log('03-threat ok');

  // 打开剖面
  const xray = page.getByText('剖面', { exact: false }).first();
  if (await xray.count()) {
    await xray.click().catch(() => {});
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}\\04-xray.png`, fullPage: false });
    console.log('04-xray ok');
  } else {
    console.log('剖面 未找到');
  }

  // 把整页文字 dump 出来，便于人工核对世界状态是否上屏
  const bodyText = await page.evaluate(() => document.body.innerText);
  fs.writeFileSync(`${OUT}\\page-text.txt`, bodyText, 'utf8');
  console.log('--- 页面文字（节选）---');
  console.log(bodyText.slice(0, 1800));

  await browser.close();
})().catch((e) => {
  console.error('FAILED:', e);
  process.exit(1);
});
