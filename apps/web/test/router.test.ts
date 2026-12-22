import { describe, expect, it } from 'vitest';
import { canGoBack } from '../src/router.ts';

describe('canGoBack', () => {
  it('goes back to the screen before, and not when the app was opened here', () => {
    expect(canGoBack({ history: { length: 3 } })).toBe(true);
    expect(canGoBack({ history: { length: 1 } })).toBe(false);
  });
  it('does not go back to another site the tab showed before', () => {
    expect(canGoBack({ navigation: { canGoBack: false }, history: { length: 5 } })).toBe(false);
    expect(canGoBack({ navigation: { canGoBack: true }, history: { length: 5 } })).toBe(true);
  });
});
