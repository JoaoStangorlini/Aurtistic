// Este programa é um software livre (Licença AGPLv3)
'use client';

import { useEffect, useRef } from 'react';
import type { StudioLayer } from '../components/types';

export interface StudioKeyboardActions {
  selectedLayer: StudioLayer | null;
  selectedLayerIds?: string[];
  hasSelection?: boolean;
  isSelectedLocked?: boolean;
  isEditingText?: boolean;
  isCropping?: boolean;
  nudgeStepPx?: { x: number; y: number };
  onUndo: () => void;
  onRedo: () => void;
  onDeleteLayer: (id: string) => void;
  onDeleteLayersBatch?: (ids: string[]) => void;
  onDuplicateLayer: (id: string) => void;
  onDuplicateLayersBatch?: (ids: string[]) => void;
  onMoveLayer: (id: string, dx: number, dy: number) => void;
  onMoveLayersBatch?: (ids: string[], dx: number, dy: number) => void;
  onReorderLayer: (up: boolean) => void;
  onReorderLayerExtreme?: (toFront: boolean) => void;
  onToggleLock?: () => void;
  onSaveDraft: () => void;
  onClearSelection: () => void;
  onEscapeGlobal?: () => void;
  onConfirmActiveOp?: () => boolean | void;
  onGroupSelected?: () => void;
  onUngroupSelected?: () => void;
  onSelectAll?: () => void;
  onCopyLayers?: () => boolean;
  onCutLayers?: () => boolean;
  onPasteLayers?: () => string[];
  onPasteExternalImage?: (file: File) => void;
  onSelectToolV?: () => void;
  onSelectToolHand?: () => void;
  onSelectToolCrop?: () => void;
  onToggleBrush?: () => void;
  onSelectToolText?: () => void;
  onToggleEyedropper?: () => void;
  onToggleShortcuts?: () => void;
  onTempHandStart?: () => void;
  onTempHandEnd?: () => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onZoomFit?: () => void;
  onZoom100?: () => void;
}

function isTypingElement(el: HTMLElement | null): boolean {
  if (!el) return false;
  const tag = el.tagName?.toLowerCase() || '';
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (el.isContentEditable) return true;
  return false;
}

export function useStudioKeyboard(actions: StudioKeyboardActions) {
  const spaceHeldRef = useRef(false);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useEffect(() => {
    const isTypingTarget = (e: Event) => {
      const act = actionsRef.current;
      const activeEl = document.activeElement as HTMLElement | null;
      const targetEl = e.target as HTMLElement | null;
      return Boolean(act.isEditingText || isTypingElement(activeEl) || isTypingElement(targetEl));
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const act = actionsRef.current;
      const isInput = isTypingTarget(e);
      const isCtrlOrCmd = e.ctrlKey || e.metaKey;

      // Regra crítica de foco: nunca intercepta atalhos de edição ou teclas únicas dentro de inputs/texto
      if (isInput) {
        if (isCtrlOrCmd && e.key.toLowerCase() === 's') {
          e.preventDefault();
          act.onSaveDraft();
        }
        return;
      }

      const activeTag = (document.activeElement as HTMLElement | null)?.tagName?.toLowerCase();
      const isFocusedButton = activeTag === 'button';

      // Espaço segurado -> Mão (Pan) temporária (desfoca botão de UI se focado)
      if (e.code === 'Space' && !isCtrlOrCmd && !e.altKey) {
        e.preventDefault();
        if (isFocusedButton) {
          (document.activeElement as HTMLElement)?.blur();
        }
        if (e.repeat) return;
        if (!spaceHeldRef.current) {
          spaceHeldRef.current = true;
          act.onTempHandStart?.();
        }
        return;
      }

      // Enter -> Confirmar operação ativa (ex.: aplicar corte)
      if (e.key === 'Enter' && !isCtrlOrCmd && !e.altKey && !isFocusedButton) {
        if (act.isCropping && act.onConfirmActiveOp) {
          e.preventDefault();
          act.onConfirmActiveOp();
          return;
        }
      }

      // Cheatsheet global (?)
      if (e.key === '?' && !isCtrlOrCmd && !e.altKey) {
        e.preventDefault();
        act.onToggleShortcuts?.();
        return;
      }

      // Undo / Redo: Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl/Cmd+Y
      if (isCtrlOrCmd && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) act.onRedo();
        else act.onUndo();
        return;
      }
      if (isCtrlOrCmd && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        act.onRedo();
        return;
      }

      // Salvar imediato: Ctrl/Cmd+S
      if (isCtrlOrCmd && e.key.toLowerCase() === 's') {
        e.preventDefault();
        act.onSaveDraft();
        return;
      }

      // Zoom por teclado: Ctrl/Cmd + (+/-/0/1)
      if (isCtrlOrCmd && !e.altKey) {
        if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
          if (act.onZoomIn) {
            e.preventDefault();
            act.onZoomIn();
            return;
          }
        }
        if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
          if (act.onZoomOut) {
            e.preventDefault();
            act.onZoomOut();
            return;
          }
        }
        if (e.key === '0' || e.code === 'Numpad0') {
          if (act.onZoomFit) {
            e.preventDefault();
            act.onZoomFit();
            return;
          }
        }
        if (e.key === '1' || e.code === 'Numpad1') {
          if (act.onZoom100) {
            e.preventDefault();
            act.onZoom100();
            return;
          }
        }
      }

      // Selecionar tudo: Ctrl/Cmd+A
      if (isCtrlOrCmd && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        act.onSelectAll?.();
        return;
      }

      // Área de transferência: Ctrl/Cmd+C, Ctrl/Cmd+X, Ctrl/Cmd+V
      if (isCtrlOrCmd && !e.shiftKey && !e.altKey) {
        const lowerKey = e.key.toLowerCase();
        const hasDomSelection = Boolean(typeof window !== 'undefined' && window.getSelection?.()?.toString().trim());
        if (lowerKey === 'c' && !hasDomSelection) {
          if (act.onCopyLayers?.()) {
            e.preventDefault();
          }
          return;
        }
        if (lowerKey === 'x' && !hasDomSelection) {
          if (act.onCutLayers?.()) {
            e.preventDefault();
          }
          return;
        }
        if (lowerKey === 'v' && !hasDomSelection) {
          const pastedIds = act.onPasteLayers?.() || [];
          if (pastedIds.length > 0) {
            e.preventDefault();
          }
          // Se clipboard interno vazio, não dá preventDefault para permitir evento 'paste' com imagem externa
          return;
        }
      }

      // Agrupar / Desagrupar: Ctrl/Cmd+G / Ctrl/Cmd+Shift+G
      if (isCtrlOrCmd && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (e.shiftKey) act.onUngroupSelected?.();
        else act.onGroupSelected?.();
        return;
      }

      // Bloquear / Desbloquear: Ctrl/Cmd+L
      if (isCtrlOrCmd && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l') {
        if (act.onToggleLock && (act.selectedLayer || act.hasSelection)) {
          e.preventDefault();
          act.onToggleLock();
          return;
        }
      }

      // Atalhos de ferramenta de 1 tecla (sem modificadores)
      if (!isCtrlOrCmd && !e.altKey && !e.metaKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'v') {
          e.preventDefault();
          act.onSelectToolV?.();
          return;
        }
        if (lower === 'h' && act.onSelectToolHand) {
          e.preventDefault();
          act.onSelectToolHand();
          return;
        }
        if (lower === 'c' && act.onSelectToolCrop) {
          e.preventDefault();
          act.onSelectToolCrop();
          return;
        }
        if (lower === 'b' && act.onToggleBrush) {
          e.preventDefault();
          act.onToggleBrush();
          return;
        }
        if (lower === 't' && act.onSelectToolText) {
          e.preventDefault();
          act.onSelectToolText();
          return;
        }
        if (lower === 'i' && act.onToggleEyedropper) {
          e.preventDefault();
          act.onToggleEyedropper();
          return;
        }
      }

      // Escape global (cancela corte, conta-gotas, pincel ou limpa seleção)
      if (e.key === 'Escape') {
        act.onEscapeGlobal?.();
        if (!act.isCropping && (act.selectedLayer || act.hasSelection)) {
          act.onClearSelection();
        }
        return;
      }

      // Ações que exigem seleção
      const hasAnySelection = Boolean(act.selectedLayer || act.hasSelection || (act.selectedLayerIds && act.selectedLayerIds.length > 0));
      if (!hasAnySelection) return;

      const effectivelyLocked = Boolean(act.selectedLayer?.locked || act.isSelectedLocked);
      const multiIds = act.selectedLayerIds && act.selectedLayerIds.length > 1 ? act.selectedLayerIds : null;
      const targetId = act.selectedLayer?.id || act.selectedLayerIds?.[0] || '';

      // Delete / Backspace
      if ((e.key === 'Delete' || e.key === 'Backspace') && !effectivelyLocked) {
        e.preventDefault();
        if (multiIds && act.onDeleteLayersBatch) {
          act.onDeleteLayersBatch(multiIds);
        } else {
          act.onDeleteLayer(targetId);
        }
        return;
      }

      // Duplicar camada(s): Ctrl/Cmd+D ou Ctrl/Cmd+J
      if (isCtrlOrCmd && (e.key.toLowerCase() === 'd' || e.key.toLowerCase() === 'j')) {
        e.preventDefault();
        if (effectivelyLocked) return;
        if (multiIds && act.onDuplicateLayersBatch) {
          act.onDuplicateLayersBatch(multiIds);
        } else {
          act.onDuplicateLayer(targetId);
        }
        return;
      }

      // Reordenação Z-index: Ctrl/Cmd+[ / ] e Ctrl/Cmd+Shift+[ / ] (e [ / ] simples)
      if (e.key === '[' || e.key === ']' || (isCtrlOrCmd && (e.code === 'BracketLeft' || e.code === 'BracketRight'))) {
        const isUp = e.key === ']' || e.code === 'BracketRight';
        if (isCtrlOrCmd && e.shiftKey && act.onReorderLayerExtreme) {
          e.preventDefault();
          act.onReorderLayerExtreme(isUp);
          return;
        }
        if (isCtrlOrCmd || !e.shiftKey) {
          e.preventDefault();
          act.onReorderLayer(isUp);
          return;
        }
      }

      // Movimentação por setas: 1px (ou Shift + Setas = 10px)
      if (effectivelyLocked) return;
      const baseStepX = act.nudgeStepPx?.x ?? 0.001;
      const baseStepY = act.nudgeStepPx?.y ?? 0.001;
      const mult = e.shiftKey ? 10 : 1;
      const stepX = baseStepX * mult;
      const stepY = baseStepY * mult;

      const moveTarget = (dx: number, dy: number) => {
        if (multiIds && act.onMoveLayersBatch) {
          act.onMoveLayersBatch(multiIds, dx, dy);
        } else {
          act.onMoveLayer(targetId, dx, dy);
        }
      };
      if (e.key === 'ArrowLeft') { e.preventDefault(); moveTarget(-stepX, 0); }
      if (e.key === 'ArrowRight') { e.preventDefault(); moveTarget(stepX, 0); }
      if (e.key === 'ArrowUp') { e.preventDefault(); moveTarget(0, -stepY); }
      if (e.key === 'ArrowDown') { e.preventDefault(); moveTarget(0, stepY); }
    };

    const handlePaste = (e: ClipboardEvent) => {
      const act = actionsRef.current;
      if (!act.onPasteExternalImage) return;
      if (isTypingTarget(e)) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.type && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            act.onPasteExternalImage(file);
            return;
          }
        }
      }
    };

    const releaseSpaceHand = () => {
      if (!spaceHeldRef.current) return;
      spaceHeldRef.current = false;
      actionsRef.current.onTempHandEnd?.();
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        releaseSpaceHand();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('paste', handlePaste);
    window.addEventListener('blur', releaseSpaceHand);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('paste', handlePaste);
      window.removeEventListener('blur', releaseSpaceHand);
    };
  }, []);
}
