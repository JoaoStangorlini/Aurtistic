// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect, useState } from 'react';
import { useTheme } from './ThemeProvider';
import { PALETTE_LIST, ORG_PALETTE_LIST, type ThemeMode } from '@/lib/theme-config';
import { normalizeOrgBrandSlug } from '@/lib/org-brand-tokens';
import { getUserOrganizationsAction } from '@/app/(dashboard)/organizacoes/actions';

export function ThemeDropdownSection({ userId }: { userId?: string }) {
  const {
    mode,
    effectivePalette,
    resolvedMode,
    setThemeMode,
    setThemePalette,
    paletteDef,
  } = useTheme();
  const [memberSlugs, setMemberSlugs] = useState<string[]>(() => {
    if (!userId || typeof window === 'undefined') return [];
    try {
      const cached = window.localStorage.getItem(`aurtistic_org_palettes_v1_${userId}`);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  useEffect(() => {
    let active = true;
    const cacheKey = userId ? `aurtistic_org_palettes_v1_${userId}` : null;

    if (cacheKey && typeof window !== 'undefined') {
      try {
        const cached = window.localStorage.getItem(cacheKey);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) setMemberSlugs(parsed);
        }
      } catch {}
    }

    void getUserOrganizationsAction()
      .then((res) => {
        if (!active || !res?.ok || !Array.isArray(res.organizations)) return;
        const slugs = Array.from(
          new Set(
            res.organizations
              .map((o: { slug?: string }) => normalizeOrgBrandSlug(o.slug))
              .filter(Boolean)
          )
        );
        setMemberSlugs(slugs);
        if (cacheKey && typeof window !== 'undefined') {
          try {
            window.localStorage.setItem(cacheKey, JSON.stringify(slugs));
          } catch {}
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [userId]);

  const availableOrgPalettes = ORG_PALETTE_LIST.filter((p) => memberSlugs.includes(p.id));

  const modeButtons: Array<{ id: ThemeMode; label: string; icon: string }> = [
    { id: 'light', label: 'Claro', icon: 'light_mode' },
    { id: 'system', label: 'Auto', icon: 'brightness_auto' },
    { id: 'dark', label: 'Escuro', icon: 'dark_mode' },
  ];

  return (
    <div
      className="px-4 py-2 space-y-3"
      onClick={(e) => {
        e.stopPropagation();
      }}
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-fg-secondary uppercase tracking-wider flex items-center gap-1.5">
          <span className="material-symbols-outlined text-[16px] text-[var(--accent-secondary)]">palette</span>
          Aparência
        </span>
        <span className="text-[10px] text-fg-muted font-medium">
          {mode === 'system' ? `Auto (${resolvedMode === 'dark' ? 'Escuro' : 'Claro'})` : ''}
        </span>
      </div>

      {/* Modo de Luminância (Claro / Auto / Escuro) */}
      <div className="grid grid-cols-3 gap-1 bg-app p-1 rounded-lg border border-border-subtle">
        {modeButtons.map((btn) => {
          const isActive = mode === btn.id;
          return (
            <button
              key={btn.id}
              type="button"
              onClick={() => setThemeMode(btn.id)}
              className={`flex items-center justify-center gap-1 py-1.5 px-2 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                isActive
                  ? 'bg-surface text-fg shadow-sm border border-border-strong'
                  : 'text-fg-secondary hover:text-fg'
              }`}
              title={`Ativar modo ${btn.label}`}
            >
              <span className="material-symbols-outlined text-[14px]">{btn.icon}</span>
              {btn.label}
            </button>
          );
        })}
      </div>

      {/* Seletor de Paleta */}
      <div className="space-y-2 pt-1">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-fg-muted">Cores de Destaque:</span>
          <span className="text-fg font-semibold truncate max-w-[140px] text-right">
            {paletteDef.name}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          {PALETTE_LIST.map((p) => {
            const isSelected = effectivePalette === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setThemePalette(p.id)}
                title={p.name}
                aria-label={`Selecionar tema ${p.name}`}
                className={`relative w-8 h-8 rounded-full transition-transform hover:scale-110 flex items-center justify-center shrink-0 cursor-pointer ${
                  isSelected
                    ? 'ring-2 ring-fg ring-offset-2 ring-offset-[var(--bg-surface)] scale-105 shadow-md'
                    : 'opacity-80 hover:opacity-100 border border-border-subtle'
                }`}
                style={{
                  background: `linear-gradient(135deg, ${p.preview.primary} 50%, ${p.preview.secondary} 50%)`,
                }}
              >
                {isSelected && (
                  <span className="material-symbols-outlined text-[14px] text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)] font-bold">
                    check
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {availableOrgPalettes.length > 0 && (
          <div className="pt-2 border-t border-border-subtle/60 space-y-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted block">
              Temas de Organizações
            </span>
            <div className="flex flex-wrap gap-1.5">
              {availableOrgPalettes.map((p) => {
                const isSelected = effectivePalette === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setThemePalette(p.id)}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-surface border-[var(--accent-primary)] text-fg shadow-sm'
                        : 'bg-app border-border-subtle text-fg-secondary hover:text-fg'
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/20"
                      style={{
                        background: `linear-gradient(135deg, ${p.preview.primary} 50%, ${p.preview.secondary} 50%)`,
                      }}
                    />
                    <span>
                      {p.id === 'labdiv'
                        ? 'LabDiv'
                        : p.id === 'show-da-fisica'
                          ? 'Show de Física'
                          : p.id === 'hs'
                            ? 'HUB Studio'
                            : p.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
