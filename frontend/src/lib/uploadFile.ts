// Швидкий погляд на файл набору в браузері (S-53): одразу сказати, якщо він точно не підійде, і підказати поля форми.
// Остаточно перевіряє сервер (Q-01 – Q-11); тут — лише те, через що він відмовив би цілком.
export const MAX_BYTES = 5 * 1024 * 1024;
const HEADER = 'country,indicator,breakdown,period,value,note';
// Excel / ZIP, PDF, старий Excel, PNG, JPEG, GIF
const BINARY = ['504b0304', '25504446', 'd0cf11e0', '89504e47', 'ffd8ff', '47494638'];

export type Inspected = { error: string } | { records: number; indicators: string[] };

export function inspect(bytes: Uint8Array): Inspected {
  if (bytes.length > MAX_BYTES) return { error: 'Файл більший за 5 МБ.' };
  const head = [...bytes.slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (BINARY.some((b) => head.startsWith(b))) return { error: 'Це не CSV і не JSON. Excel збережіть як CSV за шаблоном.' };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim();
  } catch {
    return { error: 'Файл не в кодуванні UTF-8. В Excel оберіть «CSV UTF-8 (розділювач — кома)».' };
  }
  if (!text) return { error: 'Файл порожній.' };
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const doc = JSON.parse(text) as unknown;
      const list = Array.isArray(doc) ? doc : (doc as { observations?: unknown }).observations;
      if (!Array.isArray(list)) return { error: 'У JSON немає масиву observations.' };
      return done(list.map((x) => (x as { indicator?: unknown } | null)?.indicator));
    } catch {
      return { error: 'JSON пошкоджено.' };
    }
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const header = lines[0].split(',').map((h) => h.trim()).join(',');
  if (header !== HEADER)
    return {
      error: lines[0].includes(';')
        ? 'Розділювач має бути кома, а не крапка з комою. В Excel оберіть «CSV UTF-8 (розділювач — кома)».'
        : 'Перший рядок не за шаблоном. Завантажте шаблон CSV і перенесіть дані в нього.',
    };
  return done(lines.slice(1).map((l) => l.split(',')[1]?.trim()));
}

function done(indicators: unknown[]): Inspected {
  if (!indicators.length) return { error: 'У файлі немає записів.' };
  return {
    records: indicators.length,
    indicators: [...new Set(indicators.filter((x): x is string => typeof x === 'string' && x !== ''))],
  };
}
