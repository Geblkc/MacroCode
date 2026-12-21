import { describe, expect, it } from 'vitest';
import { SPLASH_MAX_MS, SPLASH_MIN_MS, splashDismissReason } from './splash';

describe('splashDismissReason — splash ne zaman kalkar?', () => {
  it('boot bitse bile en az görünür kalma süresi dolmadan kalkmaz', () => {
    expect(splashDismissReason(0, true)).toBeNull();
    expect(splashDismissReason(SPLASH_MIN_MS - 1, true)).toBeNull();
  });

  it('boot bittiyse minimum süre dolunca kalkar', () => {
    expect(splashDismissReason(SPLASH_MIN_MS, true)).toBe('booted');
    expect(splashDismissReason(SPLASH_MIN_MS + 500, true)).toBe('booted');
  });

  it('boot bitmediyse minimum süre dolsa da bekler', () => {
    expect(splashDismissReason(SPLASH_MIN_MS, false)).toBeNull();
    expect(splashDismissReason(SPLASH_MAX_MS - 1, false)).toBeNull();
  });

  it('boot güvenlik üst sınırını aşarsa splash yine de kalkar', () => {
    expect(splashDismissReason(SPLASH_MAX_MS, false)).toBe('timeout');
    expect(splashDismissReason(SPLASH_MAX_MS + 1000, false)).toBe('timeout');
  });
});
