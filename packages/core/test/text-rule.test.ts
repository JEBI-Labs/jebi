import { describe, expect, it } from 'vitest';
import { JEBI_NAME_RULE, blockRegistry, blockUserParams, textRuleError, textRuleHint, textRuleLowercase, textRuleServerError } from '../src';

const up = { label: 'Your name (a-z, 0-9, -)', pattern: '[a-z0-9-]{3,32}', minLength: 3, maxLength: 32 };

describe('textRuleHint', () => {
  it('puts the seed name patterns in words', () => {
    expect(textRuleHint(up)).toBe('Use lowercase letters, numbers and hyphens, 3–32 characters.');
    expect(textRuleHint(JEBI_NAME_RULE)).toBe('Use lowercase letters, numbers and hyphens, 3–32 characters, not starting or ending with a hyphen.');
  });
  it('describes other classes, escapes and bounds', () => {
    expect(textRuleHint({ label: 'Tag', pattern: '[A-Za-z_]+', maxLength: 10 })).toBe('Use letters and underscores, up to 10 characters.');
    expect(textRuleHint({ label: 'Code', pattern: '\\d{6}', minLength: 6, maxLength: 6 })).toBe('Use numbers, exactly 6 characters.');
    expect(textRuleHint({ label: 'Memo', minLength: 1, maxLength: 256 })).toBeNull();
    expect(textRuleHint({ label: 'Memo', minLength: 2, maxLength: 256 })).toBe('Use at least 2 characters.');
  });
  it('gives up on patterns it cannot describe', () => {
    for (const pattern of ['jebi-[a-z]+', 'a|b', '.+', '[^x]+', '[a-f]+', '(?=x)[a-z]+', '[a-z']) {
      expect(textRuleHint({ label: 'X', pattern }), pattern).toBeNull();
    }
  });
});

describe('textRuleError', () => {
  it('explains a bad value in plain words, and passes a good one', () => {
    expect(textRuleError(up, 'JEBI_MASTER')).toBe('Use lowercase letters, numbers and hyphens, 3–32 characters.');
    expect(textRuleError(up, 'ab')).toBe('Use lowercase letters, numbers and hyphens, 3–32 characters.');
    expect(textRuleError(up, 'jebi-master')).toBeNull();
    expect(textRuleError(up, '  jebi  ')).toBeNull();
    expect(textRuleError(up, '')).toBeNull();
    expect(textRuleError(JEBI_NAME_RULE, '-jebi')).toMatch(/not starting or ending with a hyphen/);
  });
  it('falls back to the label when the pattern has no words, or the hint would not help', () => {
    expect(textRuleError({ label: 'Ticker (e.g. jebi-x)', pattern: 'jebi-[a-z]+' }, 'x')).toBe("This doesn't match the required format: Ticker.");
    // Only lowercase, digits and hyphens, right length, edges fine: a rule the hint does not state.
    expect(textRuleError({ label: 'Slug', pattern: '[a-z]+(?:-[a-z]+)*', maxLength: 20 }, 'ab--cd')).toBe("This doesn't match the required format: Slug.");
  });
  it('the server message names the field', () => {
    expect(textRuleServerError(up, 'JEBI_MASTER')).toBe('Your name: use lowercase letters, numbers and hyphens, 3–32 characters.');
    expect(textRuleServerError({ label: 'Ticker', pattern: 'jebi-[a-z]+' }, 'x')).toBe("Ticker: this doesn't match the required format.");
  });
});

describe('textRuleLowercase', () => {
  it('only when the pattern allows a-z and no capitals', () => {
    expect(textRuleLowercase(up.pattern)).toBe(true);
    expect(textRuleLowercase(JEBI_NAME_RULE.pattern)).toBe(true);
    expect(textRuleLowercase('[A-Za-z]+')).toBe(false);
    expect(textRuleLowercase('\\w+')).toBe(false);
    expect(textRuleLowercase('jebi-[a-z]+')).toBe(true);
    expect(textRuleLowercase('X[a-z]+')).toBe(false);
    expect(textRuleLowercase(undefined)).toBe(false);
  });
});

describe('seed name blocks', () => {
  it('jebi.names.claim matches the builder rule', () => {
    const [f] = blockUserParams(blockRegistry.get('jebi.names.claim')!);
    expect({ label: f.label, pattern: f.pattern, minLength: f.minLength, maxLength: f.maxLength }).toEqual({ ...JEBI_NAME_RULE });
  });
});
