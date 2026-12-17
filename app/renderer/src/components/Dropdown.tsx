import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface Option<V extends string> {
  value: V;
  label: string;
  description?: string;
  icon?: ReactNode;
  extra?: ReactNode;
}

export function Dropdown<V extends string>(props: {
  value: V;
  options: Option<V>[];
  onChange(value: V): void;
  title?: string;
  align?: 'left' | 'right';
  up?: boolean;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const current = props.options.find((o) => o.value === props.value) ?? props.options[0];

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div className="dropdown" ref={root}>
      <button className={'dropdown-trigger' + (props.compact ? ' compact' : '')} title={props.title} onClick={() => setOpen(!open)}>
        {current?.icon}
        <span>{current?.label}</span>
        <ChevronDown size={14} className="chevron" />
      </button>
      {open && (
        <div className={'dropdown-menu ' + (props.align ?? 'left') + (props.up ? ' up' : '')}>
          {props.title && <div className="dropdown-title">{props.title}</div>}
          {props.options.map((o) => (
            <button
              key={o.value}
              className={'dropdown-option' + (o.value === props.value ? ' selected' : '')}
              onClick={() => {
                props.onChange(o.value);
                setOpen(false);
              }}
            >
              {o.icon && <span className="option-icon">{o.icon}</span>}
              <span className="option-text">
                <span className="option-label">{o.label}</span>
                {o.description && <span className="option-description">{o.description}</span>}
              </span>
              {o.extra}
              {o.value === props.value && <Check size={15} className="option-check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
