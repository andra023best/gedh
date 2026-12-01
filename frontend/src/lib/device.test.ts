import { describe, expect, it } from 'vitest';
import { browserName, systemName } from './device';

const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

describe('назва пристрою', () => {
  it('система: модель телефона, Windows 11, запасний варіант з User-Agent', () => {
    expect(systemName(WIN, { platform: 'Windows', platformVersion: '15.0.0' })).toBe('Windows 11');
    expect(systemName(WIN, { platform: 'Windows', platformVersion: '10.0.0' })).toBe('Windows 10');
    expect(systemName(WIN)).toBe('Windows');
    expect(systemName('Mozilla/5.0 (Linux; Android 10; K) Chrome/142 Mobile', { model: 'Redmi Note 12' })).toBe('Redmi Note 12');
    expect(systemName('Mozilla/5.0 (Linux; Android 13; SM-A546B) Firefox/140')).toBe('SM-A546B');
    expect(systemName('Mozilla/5.0 (Linux; Android 10; K) Chrome/142')).toBe('Android');
    expect(systemName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604')).toBe('iPhone');
  });
  it('браузер: спершу назва від самого браузера', () => {
    expect(browserName(WIN, [{ brand: 'Google Chrome', version: '142' }])).toBe('Chrome');
    expect(browserName(`${WIN} Edg/142.0`)).toBe('Edge');
    expect(browserName('Mozilla/5.0 Gecko/20100101 Firefox/140.0')).toBe('Firefox');
  });
});
