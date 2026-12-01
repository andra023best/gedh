// Коди звіряються з самими контурами: англійська назва за кодом має збігатися з назвою в атласі.
import { describe, expect, it } from 'vitest';
import { ALPHA2, countryName } from './countryNames';
import { loadWorld } from './world';

const key = (s: string) =>
  s
    .normalize('NFD')
    .toLowerCase()
    .replace(/\b(of|the|and|is|islands|rep|republic|dem)\b/g, '')
    .replace(/[^a-z]/g, '');
// назви, які атлас скорочує або пише інакше; код перевірено вручну
const ALIASES: Record<string, string> = {
  'W. Sahara': 'EH',
  'United States of America': 'US',
  'Dem. Rep. Congo': 'CD',
  'Fr. S. Antarctic Lands': 'TF',
  'Central African Rep.': 'CF',
  Congo: 'CG',
  'Eq. Guinea': 'GQ',
  Palestine: 'PS',
  Myanmar: 'MM',
  Turkey: 'TR',
  Macedonia: 'MK',
  'Bosnia and Herz.': 'BA',
  'S. Sudan': 'SS',
  "Côte d'Ivoire": 'CI',
};

describe('назви країн на карті', () => {
  it('кожен контур має назву українською, а код відповідає контуру', async () => {
    const wrong: string[] = [];
    for (const s of await loadWorld()) {
      if (/[A-Za-z]/.test(countryName(s.id, s.name, 'uk'))) wrong.push(`${s.name}: немає назви українською`);
      if (s.name in ALIASES) {
        if (ALPHA2[s.id] !== ALIASES[s.name]) wrong.push(`${s.name}: ${ALPHA2[s.id]}`);
      } else if (ALPHA2[s.id] && key(countryName(s.id, '', 'en')) !== key(s.name)) wrong.push(`${s.name} ≠ ${countryName(s.id, '', 'en')}`);
    }
    expect(wrong).toEqual([]);
  });

  it('росія українською — з малої літери, англійською — як звичайно', () => {
    expect(countryName('643', 'Russia', 'uk')).toBe('росія');
    expect(countryName('643', 'Russia', 'en')).toBe('Russia');
    expect(countryName('804', 'Ukraine', 'uk')).toBe('Україна');
  });
});
