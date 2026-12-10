import type { SynapseApi } from '../../main/preload';

declare global {
  interface Window {
    synapse: SynapseApi;
  }
}

export {};
