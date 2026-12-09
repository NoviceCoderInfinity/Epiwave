export interface SliderSpec {
  label: string;
  min: number;
  max: number;
  /** Step in value units (ignored for log sliders). */
  step?: number;
  value: number;
  /** Map the slider logarithmically between min and max (min must be > 0). */
  log?: boolean;
  hint?: string;
  format: (v: number) => string;
  onInput: (v: number) => void;
}

export interface SliderHandle {
  el: HTMLElement;
  set(value: number): void;
  setHint(text: string): void;
}

const LOG_RESOLUTION = 1000;

export function createSlider(parent: HTMLElement, spec: SliderSpec): SliderHandle {
  const row = document.createElement('label');
  row.className = 'slider';
  const head = document.createElement('div');
  head.className = 'slider-head';
  const name = document.createElement('span');
  name.textContent = spec.label;
  const out = document.createElement('output');
  head.append(name, out);
  const input = document.createElement('input');
  input.type = 'range';
  const hint = document.createElement('small');
  hint.className = 'hint';
  if (spec.hint) hint.textContent = spec.hint;
  row.append(head, input);
  if (spec.hint) row.append(hint);

  const toValue = (raw: number) =>
    spec.log ? spec.min * Math.pow(spec.max / spec.min, raw / LOG_RESOLUTION) : raw;
  const toRaw = (v: number) =>
    spec.log ? (Math.log(v / spec.min) / Math.log(spec.max / spec.min)) * LOG_RESOLUTION : v;

  if (spec.log) {
    input.min = '0';
    input.max = String(LOG_RESOLUTION);
    input.step = '1';
  } else {
    input.min = String(spec.min);
    input.max = String(spec.max);
    input.step = String(spec.step ?? 1);
  }

  // The track is painted up to the thumb via --fill (WebKit has no native progress part).
  const paintFill = () => {
    const lo = Number(input.min);
    const hi = Number(input.max);
    input.style.setProperty('--fill', `${((Number(input.value) - lo) / (hi - lo)) * 100}%`);
  };
  const set = (v: number) => {
    input.value = String(toRaw(v));
    out.textContent = spec.format(v);
    paintFill();
  };
  set(spec.value);
  input.addEventListener('input', () => {
    const v = toValue(Number(input.value));
    out.textContent = spec.format(v);
    paintFill();
    spec.onInput(v);
  });

  parent.append(row);
  return {
    el: row,
    set,
    setHint: (text) => {
      hint.textContent = text;
      if (!hint.isConnected) row.append(hint);
    },
  };
}

export interface ToggleHandle {
  el: HTMLElement;
  input: HTMLInputElement;
  set(on: boolean): void;
  setDisabled(disabled: boolean): void;
  setHint(text: string): void;
}

export function createToggle(
  parent: HTMLElement,
  label: string,
  hint: string,
  onChange: (on: boolean) => void,
): ToggleHandle {
  const row = document.createElement('label');
  row.className = 'toggle';
  const input = document.createElement('input');
  input.type = 'checkbox';
  const knob = document.createElement('span');
  knob.className = 'switch';
  const text = document.createElement('span');
  text.className = 'toggle-text';
  const title = document.createElement('span');
  title.textContent = label;
  const small = document.createElement('small');
  small.className = 'hint';
  small.textContent = hint;
  text.append(title, small);
  row.append(input, knob, text);
  input.addEventListener('change', () => onChange(input.checked));
  parent.append(row);
  return {
    el: row,
    input,
    set: (on) => {
      input.checked = on;
    },
    setDisabled: (disabled) => {
      input.disabled = disabled;
      row.classList.toggle('disabled', disabled);
    },
    setHint: (text) => {
      small.textContent = text;
    },
  };
}
