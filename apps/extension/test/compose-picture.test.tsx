import { beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { PRESETS, PRESET_NAMES, THUMBS, isJebiPicture, presetUrl, type Preset } from '@jebi/ui';
import { PicturePresets } from '../entrypoints/x.content/panel/ComposeTab';
import { API_BASE } from '../entrypoints/x.content/config';
import { hostOrigins } from '../utils/hosts';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function render(value: Preset | null, onChange = vi.fn()) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  act(() => { createRoot(el).render(<PicturePresets value={value} onChange={onChange} />); });
  return { el, onChange };
}

describe('Compose picture: JEBI presets only (the server accepts nothing else)', () => {
  it('offers the default and every house photograph as radios, with embedded thumbnails', () => {
    const { el } = render(null);
    const radios = [...el.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios).toHaveLength(PRESETS.length + 1);
    expect(radios[0].checked).toBe(true);
    const imgs = [...el.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(imgs).toEqual(PRESETS.map((p) => THUMBS[p]));
    expect(el.querySelector('input[type="text"], input:not([type])')).toBeNull();
    expect(el.textContent).toContain('compose on the site');
  });

  it('picking a preset reports it; its URL is a JEBI picture on the API origin', () => {
    const { el, onChange } = render(null);
    const tip = [...el.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => r.getAttribute('aria-label') === PRESET_NAMES.tip)!;
    act(() => { tip.click(); });
    expect(onChange).toHaveBeenCalledWith('tip');
    expect(isJebiPicture(presetUrl(API_BASE, 'tip'), hostOrigins([new URL(API_BASE).host]))).toBe(true);
  });

  it('shows the chosen preset as checked', () => {
    const { el } = render('stamp');
    const checked = el.querySelector<HTMLInputElement>('input:checked')!;
    expect(checked.getAttribute('aria-label')).toBe(PRESET_NAMES.stamp);
  });
});
