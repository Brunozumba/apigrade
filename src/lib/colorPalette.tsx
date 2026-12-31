import React from 'react';
import { Check, RotateCcw } from 'lucide-react';

export interface ColorPreset {
  hex: string;
  label: string;
}

export const COLOR_PRESETS: ColorPreset[] = [
  { hex: '#10b981', label: 'Verde' },
  { hex: '#8b5cf6', label: 'Roxo' },
  { hex: '#2563eb', label: 'Azul' },
  { hex: '#0ea5e9', label: 'Azul Claro' },
  { hex: '#14b8a6', label: 'Turquesa' },
  { hex: '#f59e0b', label: 'Âmbar' },
  { hex: '#f97316', label: 'Laranja' },
  { hex: '#f43f5e', label: 'Rosa' },
  { hex: '#6366f1', label: 'Índigo' },
  { hex: '#64748b', label: 'Cinza' },
];

export const DEFAULT_MANAGED_COLOR = '#10b981'; // Emerald = created by ApiGrade
export const DEFAULT_EXTERNAL_COLOR = '#8b5cf6'; // Violet = from another app

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHexColor(value: string | null | undefined): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value.trim());
}

export function resolveAccentHex(
  customColor: string | null | undefined,
  isManagedOrGenerated: boolean,
  fallbackColor?: string | null
): string {
  if (isValidHexColor(customColor)) return customColor.trim().toLowerCase();
  if (isValidHexColor(fallbackColor)) return fallbackColor.trim().toLowerCase();
  return isManagedOrGenerated ? DEFAULT_MANAGED_COLOR : DEFAULT_EXTERNAL_COLOR;
}

export function getColorLabel(hex: string | null | undefined): string {
  if (!isValidHexColor(hex)) return 'Padrão';
  const normalized = hex.trim().toLowerCase();
  const preset = COLOR_PRESETS.find((p) => p.hex === normalized);
  return preset ? preset.label : normalized.toUpperCase();
}

export function hexToRgba(hex: string, alpha: number): string {
  const safe = isValidHexColor(hex) ? hex.trim().slice(1) : '64748b';
  const r = parseInt(safe.slice(0, 2), 16);
  const g = parseInt(safe.slice(2, 4), 16);
  const b = parseInt(safe.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface ColorPickerProps {
  value: string | null;
  onChange: (next: string | null) => void;
  defaultHex?: string;
  label?: string;
  compact?: boolean;
}

export const ColorPicker: React.FC<ColorPickerProps> = ({
  value,
  onChange,
  defaultHex = DEFAULT_MANAGED_COLOR,
  label = 'Cor de identificação',
  compact = false,
}) => {
  const effectiveHex = isValidHexColor(value) ? value.toLowerCase() : defaultHex;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-700">{label}</span>
        <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
          <span
            className="w-2.5 h-2.5 rounded-full border border-slate-300"
            style={{ backgroundColor: effectiveHex }}
            aria-hidden="true"
          />
          <span>{value ? getColorLabel(value) : `Auto (${getColorLabel(defaultHex)})`}</span>
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {COLOR_PRESETS.map((preset) => {
          const selected = isValidHexColor(value) && value.toLowerCase() === preset.hex;
          return (
            <button
              key={preset.hex}
              type="button"
              onClick={() => onChange(preset.hex)}
              title={preset.label}
              aria-label={`Escolher cor ${preset.label}`}
              aria-pressed={selected}
              className={`rounded-full flex items-center justify-center transition-transform cursor-pointer border ${
                compact ? 'w-6 h-6' : 'w-7 h-7'
              } ${
                selected
                  ? 'border-slate-900 scale-110 ring-2 ring-offset-1 ring-slate-400'
                  : 'border-white shadow-xs hover:scale-105'
              }`}
              style={{ backgroundColor: preset.hex }}
            >
              {selected && <Check className="w-3.5 h-3.5 text-white drop-shadow" />}
            </button>
          );
        })}

        <label
          title="Escolher outra cor"
          className={`inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-50 cursor-pointer ${
            compact ? 'h-6' : 'h-7'
          }`}
        >
          <input
            type="color"
            value={effectiveHex}
            onChange={(e) => onChange(e.target.value.toLowerCase())}
            aria-label="Cor personalizada"
            className="w-3.5 h-3.5 border-0 p-0 bg-transparent cursor-pointer"
          />
          <span>Outra</span>
        </label>

        {value && (
          <button
            type="button"
            onClick={() => onChange(null)}
            title="Voltar à cor padrão"
            className={`inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 text-[11px] text-slate-600 hover:bg-slate-100 cursor-pointer ${
              compact ? 'h-6' : 'h-7'
            }`}
          >
            <RotateCcw className="w-3 h-3" />
            <span>Auto</span>
          </button>
        )}
      </div>
    </div>
  );
};
