import type { ActivitySection, TabItem, TabKind } from '../../shared/types';
import type { IconName } from '../ui/icons';

/**
 * Registro central de extensões do Synapse.
 * Permite a você (ou outros agentes de IA) registrar novos tipos de Abas
 * ou novos ícones/telas na Activity Bar sem alterar o motor de Split View.
 */

export interface TabViewController {
  mount(container: HTMLElement): void | Promise<void>;
  dispose(): void;
}

export type TabViewFactory = (
  tab: TabItem,
  leafId: string
) => TabViewController;

export interface ActivityBarExtension {
  id: ActivitySection;
  label: string;
  icon?: IconName;
  iconSvg?: string;
  position: 'top' | 'bottom';
  shortcutHint?: string;
  onClick?: () => void;
}

class ModuleRegistry {
  private readonly tabFactories = new Map<TabKind, TabViewFactory>();
  private readonly activityItems: ActivityBarExtension[] = [];

  public registerTabView(kind: TabKind, factory: TabViewFactory): void {
    this.tabFactories.set(kind, factory);
  }

  public createTabView(tab: TabItem, leafId: string): TabViewController | null {
    const factory = this.tabFactories.get(tab.kind);
    return factory ? factory(tab, leafId) : null;
  }

  public registerActivityItem(item: ActivityBarExtension): void {
    const existingIdx = this.activityItems.findIndex((i) => i.id === item.id);
    if (existingIdx >= 0) {
      this.activityItems[existingIdx] = item;
    } else {
      this.activityItems.push(item);
    }
  }

  public unregisterActivityItem(id: string): void {
    const idx = this.activityItems.findIndex((i) => i.id === id);
    if (idx >= 0) {
      this.activityItems.splice(idx, 1);
    }
  }

  public getActivityItems(position: 'top' | 'bottom'): ActivityBarExtension[] {
    return this.activityItems.filter((i) => i.position === position);
  }
}

export const registry = new ModuleRegistry();
