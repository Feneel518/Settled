import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { RESOURCES, type Bag, type Resource } from '../../engine/types.ts';
import { RESOURCE_ART } from '../art.ts';
import { ICON_BOX, ICONS, RESOURCE_INFO } from '../theme.ts';

export function ResourceIcon({ r, size = 20 }: { r: Resource; size?: number }) {
  return (
    <svg class="ricon" width={size} height={size} viewBox={`0 0 ${ICON_BOX} ${ICON_BOX}`} role="img" aria-label={RESOURCE_INFO[r].label}>
      {ICONS[r].map((s) => <path d={s.d} fill={s.fill} stroke={s.stroke} stroke-width={s.width} stroke-linejoin="round" stroke-linecap="round" />)}
    </svg>
  );
}

/** A coloured chip holding a resource icon, readable on any background. */
export function Chip({ r, n, size = 18 }: { r: Resource; n?: number; size?: number }) {
  return (
    <span class="chip" style={{ '--res': RESOURCE_INFO[r].color } as JSX.CSSProperties} title={RESOURCE_INFO[r].label}>
      <ResourceIcon r={r} size={size} />
      {n !== undefined && <b>{n}</b>}
    </span>
  );
}

export function BagChips({ bag, size }: { bag: Bag; size?: number }) {
  return (
    <span class="chips">
      {RESOURCES.filter((r) => bag[r] > 0).map((r) => <Chip r={r} n={bag[r]} size={size} />)}
    </span>
  );
}

const PATHS: Record<string, string> = {
  road: 'M8 3 4 21M16 3l4 18M12 4v3M12 10.500v3M12 17v3',
  village: 'M3 11.500 12 4l9 7.500M6 10v10h12V10M10 20v-5h4v5',
  fort: 'M4 21V9h3V6h2v3h2V6h2v3h2V6h2v3h3v12ZM10 21v-5a2 2 0 0 1 4 0v5M12 6V2l4 1.500L12 5',
  card: 'M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM12 8l2 4-2 4-2-4Z',
  trade: 'M4 8h14l-3.500-4M20 16H6l3.500 4',
  sword: 'M21 3v4L11 17l-4-4L17 3ZM4.500 10.500l9 9M8.500 15.500 3.500 20.500',
  sound: 'M4 9h4l5-4v14l-5-4H4ZM16.500 8.500a5 5 0 0 1 0 7M19 6a8.500 8.500 0 0 1 0 12',
  mute: 'M4 9h4l5-4v14l-5-4H4ZM16.500 9.500l5 5M21.500 9.500l-5 5',
  help: 'M9 9a3 3 0 1 1 4.500 2.600c-1 .600-1.500 1.200-1.500 2.400M12 17.500v.100M12 2a10 10 0 1 0 .01 0',
  stats: 'M4 20V11M10 20V4M16 20v-6M22 20H2',
  gear: 'M12 8.500a3.500 3.500 0 1 0 .01 0ZM19 12l2-1.200-2-3.600-2.200.700-2-1.200L14.300 4H9.700l-.5 2.700-2 1.200L5 7.200l-2 3.600L5 12l-2 1.200 2 3.600 2.200-.700 2 1.200.5 2.700h4.600l.5-2.700 2-1.200 2.200.700 2-3.600Z',
  exit: 'M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10',
  log: 'M5 6h14M5 12h14M5 18h9',
  check: 'M4 12.500 9.500 18 20 6.500',
  close: 'M6 6l12 12M18 6 6 18',
  left: 'M14 5 7 12l7 7',
  right: 'M10 5l7 7-7 7',
  plus: 'M12 5v14M5 12h14',
  menu: 'M4 7h16M4 12h16M4 17h16',
  cube: 'M12 3l8 4.500v9L12 21l-8-4.500v-9ZM4 7.500l8 4.500 8-4.500M12 12v9',
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2ZM9 4v14M15 6v14',
  minus: 'M5 12h14',
  compass: 'M12 2a10 10 0 1 0 .01 0ZM15.500 8.500 13.500 13.500 8.500 15.500 10.500 10.500Z',
  crown: 'M3 7l4.500 4L12 4l4.500 7L21 7l-2 12H5Z',
  copy: 'M9 9h11v12H9ZM5 15H4V3h11v2',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4 3.600-6 8-6s8 2 8 6',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0ZM8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13v4M8 20h8M10 17h4v3h-4Z',
  star: 'M12 3.500l2.600 5.400 5.900.800-4.300 4.100 1.100 5.900L12 16.900l-5.300 2.800 1.100-5.900-4.300-4.100 5.900-.800Z',
};

export function Icon({ name, size = 20 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Modal(props: { title: string; onClose?: () => void; children: ComponentChildren; wide?: boolean; peek?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => before?.focus?.();
  }, []);
  return (
    <div class={`veil${props.peek ? ' peek' : ''}`} onClick={(e) => e.target === e.currentTarget && props.onClose?.()}>
      <div
        class={`modal panel${props.wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        tabIndex={-1}
        ref={box}
        onKeyDown={(e) => e.key === 'Escape' && props.onClose?.()}
      >
        <header>
          <h2>{props.title}</h2>
          {props.onClose && <button class="icon-btn" onClick={props.onClose} aria-label="Close"><Icon name="close" /></button>}
        </header>
        {props.children}
      </div>
    </div>
  );
}

export function Segmented<T extends string | number>(props: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  return (
    <div class="segmented" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button type="button" role="radio" aria-checked={o.value === props.value} class={o.value === props.value ? 'on' : ''} disabled={props.disabled} onClick={() => props.onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle(props: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label class="toggle" for={props.id}>
      <span>
        {props.label}
        {props.hint && <small>{props.hint}</small>}
      </span>
      <input id={props.id} type="checkbox" checked={props.checked} disabled={props.disabled} onChange={(e) => props.onChange(e.currentTarget.checked)} />
      <i aria-hidden="true" />
    </label>
  );
}

/** Pick amounts of each resource, bounded per resource. */
export function BagPicker(props: { value: Bag; max: (r: Resource) => number; onChange: (b: Bag) => void; have?: Bag; label: string }) {
  const set = (r: Resource, d: number) => props.onChange({ ...props.value, [r]: Math.max(0, Math.min(props.max(r), props.value[r] + d)) });
  return (
    <div class="picker" role="group" aria-label={props.label}>
      {RESOURCES.map((r) => (
        <div class={`pick${props.value[r] ? ' on' : ''}`} style={{ '--res': RESOURCE_INFO[r].color } as JSX.CSSProperties}>
          <button type="button" class="pick-main" disabled={props.value[r] >= props.max(r)} onClick={() => set(r, 1)} aria-label={`Add ${RESOURCE_INFO[r].label}`}>
            <img src={RESOURCE_ART[r]} alt="" />
            <span class="pick-label">
              {RESOURCE_INFO[r].label}
              {props.have && <small data-n={`×${props.have[r]}`}>you have {props.have[r]}</small>}
            </span>
          </button>
          <div class="pick-count">
            <button type="button" disabled={!props.value[r]} onClick={() => set(r, -1)} aria-label={`Remove ${RESOURCE_INFO[r].label}`}><Icon name="minus" size={14} /></button>
            <b>{props.value[r]}</b>
          </div>
        </div>
      ))}
    </div>
  );
}
