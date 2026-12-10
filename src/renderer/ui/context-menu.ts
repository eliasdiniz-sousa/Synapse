import { iconSvg, type IconName } from './icons';

export interface ContextMenuItem {
  type?: 'item' | 'separator';
  label?: string;
  icon?: IconName;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  submenu?: ContextMenuItem[];
  onSelect?: () => void | Promise<void>;
}

interface Point2D {
  x: number;
  y: number;
}

function crossSign(p1: Point2D, p2: Point2D, p3: Point2D): number {
  return (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
}

/**
 * Teste geométrico exato de ponto dentro de triângulo (Safe Triangle estilo Amazon).
 */
export function isPointInTriangle(
  pt: Point2D,
  v1: Point2D,
  v2: Point2D,
  v3: Point2D
): boolean {
  const d1 = crossSign(pt, v1, v2);
  const d2 = crossSign(pt, v2, v3);
  const d3 = crossSign(pt, v3, v1);

  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function isPointInRect(pt: Point2D, rect: DOMRect, pad = 2): boolean {
  return (
    pt.x >= rect.left - pad &&
    pt.x <= rect.right + pad &&
    pt.y >= rect.top - pad &&
    pt.y <= rect.bottom + pad
  );
}

let cleanupCurrentMenu: (() => void) | null = null;

export function closeContextMenu(): void {
  if (cleanupCurrentMenu) {
    cleanupCurrentMenu();
    cleanupCurrentMenu = null;
  }
}

/**
 * Menu de contexto inteligente:
 * - placement 'above-first' (padrão no painel lateral): abre acima do clique; se não couber, abre abaixo.
 * - placement 'below-cursor' (abas): ancora o canto superior esquerdo exatamente na ponta do mouse (x, y).
 * - Submenus laterais usam Safe Triangle (estilo Amazon) entre o ponto do mouse e as pontas do submenu.
 */
export function openContextMenu(options: {
  x: number;
  y: number;
  header?: string;
  placement?: 'above-first' | 'below-cursor';
  items: ContextMenuItem[];
}): void {
  closeContextMenu();

  const layer = document.getElementById('context-menu-layer');
  if (!layer) return;

  const menuEl = document.createElement('div');
  menuEl.className = 'context-menu';
  menuEl.setAttribute('role', 'menu');

  let activeSubmenu: {
    el: HTMLElement;
    triggerBtn: HTMLElement;
    anchor: Point2D;
    side: 'right' | 'left';
  } | null = null;

  const closeSubmenu = () => {
    if (activeSubmenu) {
      activeSubmenu.el.remove();
      activeSubmenu.triggerBtn.classList.remove('is-submenu-open');
      activeSubmenu = null;
    }
  };

  const onWindowMouseMove = (ev: MouseEvent) => {
    if (!activeSubmenu) return;
    const pt: Point2D = { x: ev.clientX, y: ev.clientY };
    const triggerRect = activeSubmenu.triggerBtn.getBoundingClientRect();
    const subRect = activeSubmenu.el.getBoundingClientRect();

    // 1. Se está em cima do botão "Posicionar", mantém aberto e atualiza vértice do triângulo
    if (isPointInRect(pt, triggerRect, 1)) {
      activeSubmenu.anchor = pt;
      return;
    }

    // 2. Se está dentro da janela de posicionamento (submenu), mantém aberto
    if (isPointInRect(pt, subRect, 3)) {
      return;
    }

    // 3. Triângulo seguro estilo Amazon entre o ponto do mouse e as pontas do submenu
    const farX = activeSubmenu.side === 'right' ? subRect.right : subRect.left;
    const cornerTop: Point2D = { x: farX, y: subRect.top };
    const cornerBottom: Point2D = { x: farX, y: subRect.bottom };

    if (isPointInTriangle(pt, activeSubmenu.anchor, cornerTop, cornerBottom)) {
      return;
    }

    // Saiu do triângulo e fora da janela de posicionamento -> fecha o submenu
    closeSubmenu();
  };

  if (options.header) {
    const headerEl = document.createElement('div');
    headerEl.className = 'context-menu-header';
    headerEl.textContent = options.header;
    menuEl.appendChild(headerEl);
  }

  const buildItemButton = (item: ContextMenuItem): HTMLElement => {
    if (item.type === 'separator') {
      const sep = document.createElement('div');
      sep.className = 'context-menu-sep';
      sep.setAttribute('role', 'separator');
      return sep;
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `context-menu-item ${item.danger ? 'is-danger' : ''}`.trim();
    btn.setAttribute('role', 'menuitem');
    btn.disabled = Boolean(item.disabled);

    const left = document.createElement('span');
    left.className = 'context-menu-item-main';
    if (item.icon) {
      left.innerHTML = iconSvg(item.icon);
    }
    const labelSpan = document.createElement('span');
    labelSpan.textContent = item.label ?? '';
    left.appendChild(labelSpan);
    btn.appendChild(left);

    if (item.submenu && item.submenu.length > 0) {
      const arrow = document.createElement('span');
      arrow.className = 'context-menu-hint';
      arrow.innerHTML = iconSvg('chevronRight');
      btn.appendChild(arrow);

      const openSubmenuFromEvent = (ev: MouseEvent) => {
        if (activeSubmenu?.triggerBtn === btn) return;
        closeSubmenu();

        const sub = document.createElement('div');
        sub.className = 'context-menu context-submenu';
        sub.setAttribute('role', 'menu');
        for (const subItem of item.submenu!) {
          sub.appendChild(buildItemButton(subItem));
        }
        sub.style.visibility = 'hidden';
        layer.appendChild(sub);

        const menuRect = menuEl.getBoundingClientRect();
        const btnRect = btn.getBoundingClientRect();
        const subRect = sub.getBoundingClientRect();
        const margin = 8;

        // Abre ao lado direito da janela principal; se não couber, abre ao lado esquerdo
        let side: 'right' | 'left' = 'right';
        let subLeft = menuRect.right + 4;
        if (subLeft + subRect.width > window.innerWidth - margin) {
          side = 'left';
          subLeft = Math.max(margin, menuRect.left - subRect.width - 4);
        }

        let subTop = btnRect.top - 5;
        if (subTop + subRect.height > window.innerHeight - margin) {
          subTop = Math.max(margin, window.innerHeight - subRect.height - margin);
        }

        sub.style.left = `${Math.round(subLeft)}px`;
        sub.style.top = `${Math.round(subTop)}px`;
        sub.style.visibility = 'visible';

        btn.classList.add('is-submenu-open');
        activeSubmenu = {
          el: sub,
          triggerBtn: btn,
          anchor: { x: ev.clientX, y: ev.clientY },
          side,
        };
      };

      btn.addEventListener('mouseenter', openSubmenuFromEvent);
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openSubmenuFromEvent(ev);
      });
    } else {
      if (item.hint) {
        const hintSpan = document.createElement('span');
        hintSpan.className = 'context-menu-hint';
        hintSpan.textContent = item.hint;
        btn.appendChild(hintSpan);
      }
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeContextMenu();
        void item.onSelect?.();
      });
    }

    return btn;
  };

  for (const item of options.items) {
    menuEl.appendChild(buildItemButton(item));
  }

  menuEl.style.visibility = 'hidden';
  menuEl.style.left = '0px';
  menuEl.style.top = '0px';
  layer.appendChild(menuEl);

  const rect = menuEl.getBoundingClientRect();
  const margin = 8;
  const placement = options.placement ?? 'above-first';

  let left = options.x;
  let top = options.y;

  if (placement === 'below-cursor') {
    // Canto superior esquerdo exatamente na ponta do mouse
    left = options.x;
    top = options.y;
    if (left + rect.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - rect.width - margin);
    }
    if (top + rect.height > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - rect.height - margin);
    }
  } else {
    // Abre ACIMA do lugar clicado; se não couber, abre ABAIXO
    const gap = 6;
    top = options.y - rect.height - gap;
    if (top < margin) {
      top = Math.min(options.y + gap, window.innerHeight - rect.height - margin);
    }
    if (left + rect.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - rect.width - margin);
    }
  }

  menuEl.style.left = `${Math.round(Math.max(margin, left))}px`;
  menuEl.style.top = `${Math.round(Math.max(margin, top))}px`;
  menuEl.style.visibility = 'visible';

  const onOutsidePointer = (ev: MouseEvent) => {
    const target = ev.target as Node;
    if (!menuEl.contains(target) && !activeSubmenu?.el.contains(target)) {
      closeContextMenu();
    }
  };

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      closeContextMenu();
    }
  };

  setTimeout(() => {
    window.addEventListener('mousemove', onWindowMouseMove, true);
    window.addEventListener('mousedown', onOutsidePointer, true);
    window.addEventListener('keydown', onKeyDown, true);
  }, 0);

  cleanupCurrentMenu = () => {
    closeSubmenu();
    window.removeEventListener('mousemove', onWindowMouseMove, true);
    window.removeEventListener('mousedown', onOutsidePointer, true);
    window.removeEventListener('keydown', onKeyDown, true);
    menuEl.remove();
  };
}
