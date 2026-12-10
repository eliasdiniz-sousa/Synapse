import type {
  ActivitySection,
  GitSyncStatus,
  SynapseConfig,
  ThemeStatus,
  UserSessionState,
  VaultSnapshot,
} from '../../shared/types';

export interface SynapseEvents {
  'section:changed': ActivitySection;
  'vault:updated': VaultSnapshot;
  'vault:folder-selected': string;
  'config:updated': SynapseConfig;
  'theme:updated': ThemeStatus;
  'user:changed': UserSessionState;
  'git-sync:updated': GitSyncStatus;
  'workspace:changed': void;
  'command:open-markdown': { filePath: string; inNewTab?: boolean };
  'command:open-graph': { dimension?: '2d' | '3d' };
  'graph:focus-node': { filePath: string };
  'graph:data-changed': void;
  'command:new-document': { folderPath?: string };
  'command:new-folder': { folderPath?: string };
  'command:search-documents': void;
  'command:toggle-sidebar': void;
  'file:renamed': { oldPath: string; newPath: string };
  'file:deleted': { path: string };
  'activity-bar:updated': void;
  'plugins:updated': void;
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private readonly listeners = new Map<
    keyof SynapseEvents,
    Set<Handler<never>>
  >();

  public on<K extends keyof SynapseEvents>(
    event: K,
    handler: Handler<SynapseEvents[K]>
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as Handler<never>);
    return () => {
      set?.delete(handler as Handler<never>);
    };
  }

  public emit<K extends keyof SynapseEvents>(
    event: K,
    payload: SynapseEvents[K]
  ): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      (fn as Handler<SynapseEvents[K]>)(payload);
    }
  }
}

export const bus = new EventBus();
