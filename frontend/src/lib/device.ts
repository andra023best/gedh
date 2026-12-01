// Коротка назва пристрою для списку входів у профілі (S-57): «Windows 11 · Chrome», «Redmi Note 12 · Chrome».
// Справжнього імені комп'ютера браузер не знає. На сервер іде лише ця назва, без повного User-Agent.
type Brand = { brand: string; version: string };
type Hints = { model?: string; platform?: string; platformVersion?: string };
type UAData = { brands: Brand[]; platform: string; getHighEntropyValues: (k: string[]) => Promise<Hints> };

export function browserName(ua: string, brands: Brand[] = []): string {
  for (const [mark, name] of [
    ['Microsoft Edge', 'Edge'],
    ['Opera', 'Opera'],
    ['Brave', 'Brave'],
    ['Google Chrome', 'Chrome'],
  ])
    if (brands.some((b) => b.brand === mark)) return name;
  for (const [mark, name] of [
    ['Edg/', 'Edge'],
    ['OPR/', 'Opera'],
    ['Firefox/', 'Firefox'],
    ['Chrome/', 'Chrome'],
    ['Safari/', 'Safari'],
  ])
    if (ua.includes(mark)) return name;
  return '';
}

export function systemName(ua: string, h: Hints = {}): string {
  if (h.model) return h.model; // телефон чи планшет: модель зрозуміліша за «Android»
  if (h.platform === 'Windows' || /Windows NT/.test(ua)) {
    // Windows 11 повідомляє про себе платформою 13 і вище; User-Agent завжди каже «10.0»
    const major = Number((h.platformVersion ?? '').split('.')[0]);
    return major >= 13 ? 'Windows 11' : major > 0 ? 'Windows 10' : 'Windows';
  }
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) {
    const model = /Android [\d.]+; ([^;)]+)/.exec(ua)?.[1];
    return model && model !== 'K' ? model : 'Android';
  }
  if (/Mac OS X/.test(ua)) return 'macOS';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  return /Linux/.test(ua) ? 'Linux' : '';
}

export async function deviceName(): Promise<string | null> {
  const ua = navigator.userAgent;
  const data = (navigator as Navigator & { userAgentData?: UAData }).userAgentData;
  let hints: Hints = {};
  try {
    if (data) hints = await data.getHighEntropyValues(['model', 'platformVersion']);
  } catch {
    /* браузер не дозволив — вистачить User-Agent */
  }
  const name = [systemName(ua, hints), browserName(ua, data?.brands)].filter(Boolean).join(' · ');
  return name.slice(0, 60) || null;
}
