import type { Api } from '../preload/index.ts';

declare global {
  interface Window {
    stash: Api;
  }
}
